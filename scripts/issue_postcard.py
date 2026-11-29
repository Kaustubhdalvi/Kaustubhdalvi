"""Issue one signed Little Send-Off postcard per GitHub account and trail."""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "docs" / "postcards"
TITLE = "[Postcard] The Little Send-Off"
TRAIL = "the-welcoming-committee/puzzle-trail-v1"
ISSUER = "@Kaustubhdalvi"
DESIGN = "The Little Send-Off"
REPO = "Kaustubhdalvi/Kaustubhdalvi"
VIEWER = "https://kaustubhdalvi.github.io/Kaustubhdalvi/postcard.html"
# Transit, qubits, coin, weather, rook and quiet move, in the trail's order.
ANSWERS = (1, 1, 2, 1, 1, 2)
OPT_IN = "I completed the six puzzles and would like The Little Send-Off issued to my GitHub account."
TRAIL_URL = "https://kaustubhdalvi.github.io/Kaustubhdalvi/puzzles.html"
RETRY_CLAIM = (f"Finish all six puzzles, then [open a fresh postcard claim from the trail]({TRAIL_URL}). "
               "Submit the prefilled claim without editing it.")
REPLY_MARK = "<!-- welcoming-committee:postcard-v1 -->"
ISSUE_QUERY = """
query($owner:String!, $repo:String!, $number:Int!) {
  repository(owner:$owner, name:$repo) {
    issue(number:$number) {
      id title body lastEditedAt author { login ... on User { id } }
    }
  }
}
"""


def claim_problem(body, author_login):
    """Check the submitted answers and, for named claims, the authenticated issue author."""
    lines = (body or "").replace("\r\n", "\n").strip().split("\n")
    if lines[:3] == [OPT_IN, "", "<!--"] and lines[-1] == "-->":
        lines = lines[3:-1]
    elif len(lines) != 1:
        return RETRY_CLAIM
    answer_line = "Trail answers: " + ",".join(map(str, ANSWERS))
    if len(lines) not in (1, 2) or lines[0] != answer_line:
        return RETRY_CLAIM
    if len(lines) == 2:
        match = re.fullmatch(r"Puzzler: @([A-Za-z0-9][A-Za-z0-9_-]{0,99})", lines[1])
        if not match:
            return RETRY_CLAIM
        requested = match[1]
        if requested.lower() != author_login.lower():
            return (f"The trail was played as `@{requested}` and this claim was submitted as `@{author_login}`. "
                    f"Sign in to GitHub as `@{requested}`, or change your username on the trail to `@{author_login}`, "
                    f"then [open a fresh claim]({TRAIL_URL}#postcard).")
    return None


def signature(envelope, check=True):
    args = ["node", str(ROOT / "scripts/postcard_crypto.cjs"), "verify" if check else "sign",
            str(ART / "issuer-public.pem")]
    data = json.dumps(envelope).encode() if check else envelope
    result = subprocess.run(args, input=data, capture_output=True, timeout=20)
    if check:
        return result.returncode == 0
    if result.returncode:
        raise RuntimeError("Postcard signing failed. Check the configured key and published public key.")
    return result.stdout.decode("ascii")


def make_record(issue, *, self_check=False):
    user = issue["user"]
    uid = user["id"]
    code = f"YARD-SEND-{uid}-{secrets.token_hex(6).upper()}"
    claim = {"format": "yard.postcard.v1", "purpose": "issuer-self-test" if self_check else "trail-completion",
             "code": code, "design": DESIGN, "artVersion": 2, "holder": "@" + user["login"], "holderId": uid,
             "issuer": ISSUER, "trail": TRAIL, "earnedAt": issue["created_at"], "issue": issue["number"],
             "frontSHA256": hashlib.sha256((ART / "send-off-front.jpg").read_bytes()).hexdigest(),
             "backSHA256": hashlib.sha256((ART / "send-off-back-signed.jpg").read_bytes()).hexdigest()}
    data = json.dumps(claim, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return {"payload": base64.b64encode(data).decode("ascii"), "signature": signature(data, check=False)}


def issued_code(envelope, uid):
    if not signature(envelope):
        raise ValueError("The stored postcard has an invalid issuer signature.")
    claim = json.loads(base64.b64decode(envelope["payload"], validate=True))
    if (claim["holderId"] != uid or claim["format"] != "yard.postcard.v1" or claim["issuer"] != ISSUER
            or claim["purpose"] != "trail-completion" or claim["trail"] != TRAIL or claim["design"] != DESIGN
            or ("artVersion" in claim and (type(claim["artVersion"]) is not int or claim["artVersion"] != 2))
            or not re.fullmatch(rf"YARD-SEND-{uid}-[A-F0-9]{{12}}", claim["code"])):
        raise ValueError("The stored postcard does not match this account and trail.")
    return claim["code"]


def retired_through(record):
    if not isinstance(record, dict) or "retiredThroughIssue" not in record:
        return None
    cutoff = record["retiredThroughIssue"]
    if set(record) != {"retiredThroughIssue"} or type(cutoff) is not int or cutoff < 1:
        raise ValueError("Malformed postcard retirement marker.")
    return cutoff


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class GitHub:
    def __init__(self, token):
        self.headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "welcoming-committee-postcards"}
        self.opener = build_opener(NoRedirect())

    def request(self, path, method="GET", body=None):
        headers = dict(self.headers)
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode()
        req = Request("https://api.github.com" + path, data=data, headers=headers, method=method)
        with self.opener.open(req, timeout=20) as response:
            return json.load(response)


def get_or_issue(api, issue, branch):
    uid = issue["user"]["id"]
    path = f"/repos/{REPO}/contents/postcards/records/{uid}.json"
    envelope = None
    for attempt in range(5):
        retired_sha = None
        try:
            stored = api.request(path)
        except HTTPError as exc:
            if exc.code != 404:
                raise
        else:
            record = json.loads(base64.b64decode(stored["content"]))
            cutoff = retired_through(record)
            if cutoff is None:
                return issued_code(record, uid)
            if issue["number"] <= cutoff:
                return None
            retired_sha = stored["sha"]
        if envelope is None:
            envelope = make_record(issue)
        content = base64.b64encode((json.dumps(envelope, indent=2) + "\n").encode()).decode("ascii")
        change = {"branch": branch, "message": f"Issue a puzzle postcard to GitHub user {uid}", "content": content}
        # An existing path can only be replaced if it is still the retirement marker we read.
        if retired_sha is not None:
            change["sha"] = retired_sha
        try:
            api.request(path, "PUT", change)
        except HTTPError as exc:
            # Re-read after a competing creation or an unrelated branch advance.
            if exc.code not in (409, 422) or attempt == 4:
                raise
            time.sleep(1 + attempt)
        else:
            return issued_code(envelope, uid)
    raise RuntimeError("Postcard issuance did not finish.")


def reply_and_close(api, number, body):
    path = f"/repos/{REPO}/issues/{number}"
    page = 1
    while True:
        comments = api.request(f"{path}/comments?per_page=100&page={page}")
        if any(c["user"]["login"] == "github-actions[bot]" and (c["body"] or "").startswith(REPLY_MARK)
               for c in comments):
            break
        if len(comments) < 100:
            api.request(path + "/comments", "POST", {"body": REPLY_MARK + "\n" + body})
            break
        page += 1
    api.request(path, "PATCH", {"state": "closed"})


def process(event, api):
    repo, issue = event["repository"], event["issue"]
    if (event["action"] != "opened" or repo["full_name"] != REPO or issue["title"] != TITLE
            or "pull_request" in issue):
        return
    user = issue["user"]
    if (user["type"] != "User" or user["id"] != event["sender"]["id"]
            or type(user["id"]) is not int or user["id"] < 1
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,99}", user["login"])):
        return
    owner, name = REPO.split("/")
    current = api.request("/graphql", "POST", {"query": ISSUE_QUERY, "variables": {
        "owner": owner, "repo": name, "number": issue["number"]}})
    if current.get("errors"):
        raise RuntimeError("GitHub could not confirm the original claim.")
    live = current["data"]["repository"]["issue"]
    # Never reply to a substituted or transferred issue or a different author.
    if not live or live["id"] != issue["node_id"] or (live.get("author") or {}).get("id") != user["node_id"]:
        return
    if (live["lastEditedAt"] or live["title"] != TITLE or
            (live["body"] or "").replace("\r\n", "\n") != (issue["body"] or "").replace("\r\n", "\n")):
        problem = RETRY_CLAIM
    else:
        problem = claim_problem(issue["body"], user["login"])
    if problem:
        reply_and_close(api, issue["number"], problem)
        return
    code = get_or_issue(api, issue, repo["default_branch"])
    if code is None:
        return
    reply_and_close(api, issue["number"], f"**Your Little Send-Off postcard is ready.** "
                    f"[Verify, view and download your postcard]({VIEWER}?code={code}).\n\n"
                    f"Your signed serial is `{code}`. This GitHub account keeps the same postcard on future claims.")


def self_check():
    test = {"user": {"id": 1, "login": "issuer-check"}, "number": 0, "created_at": "2000-01-01T00:00:00Z"}
    answer_line = "Trail answers: 1,1,2,1,1,2"
    legacy = f"{OPT_IN}\r\n\r\n<!--\r\n{answer_line}\r\n-->"
    named = f"{OPT_IN}\n\n<!--\n{answer_line}\nPuzzler: @Issuer-Check_acme\n-->"
    if (any(claim_problem(body, "issuer-check_acme") for body in (answer_line, legacy, named)) or
            claim_problem(named, "different-user") in (None, RETRY_CLAIM) or
            any(claim_problem(body, "issuer-check_acme") != RETRY_CLAIM for body in (
                "", "Trail answers: 1,1,2,1,1", "Trail answers: 1,1,2,1,1,0", answer_line + "\nextra",
                named.replace("Puzzler: @", "Puzzler: "), named.replace("Issuer-Check_acme", "user/name")))):
        raise RuntimeError("The six-answer and claim-account checks failed their controls.")
    envelope = make_record(test, self_check=True)
    altered = dict(envelope, payload=base64.b64encode(b"changed").decode("ascii"))
    if not signature(envelope) or signature(altered):
        raise RuntimeError("The published key failed the signature controls.")
    try:
        issued_code(envelope, 1)
    except ValueError:
        pass
    else:
        raise RuntimeError("A diagnostic signature was accepted as a completion.")
    print("Issuer self-check passed for named and legacy claims, account matching, all six answers, "
          "both artwork files and the published signing key.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-check", action="store_true")
    args = parser.parse_args()
    if args.self_check:
        self_check()
    else:
        with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as source:
            process(json.load(source), GitHub(os.environ["GH_TOKEN"]))
