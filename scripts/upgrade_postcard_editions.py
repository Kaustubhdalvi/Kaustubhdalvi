"""Add signed edition-two companions to existing Little Send-Off awards."""

import base64
from collections import Counter
import hashlib
import json
import os
import re
import time
from urllib.error import HTTPError, URLError

from issue_postcard import ART, REPO, GitHub, issued_code, retired_through, signature


def accounts(api):
    """List the registry at one main-tree snapshot without the Contents API's 1,000-file limit."""
    tree = "main"
    for directory in ("postcards", "records"):
        entries = read_tree(api, tree)
        item = next((entry for entry in entries if entry["path"] == directory), None)
        if item is None:
            return []
        if item["type"] != "tree":
            raise ValueError(f"The registry path {directory} is not a directory.")
        tree = item["sha"]
    entries = read_tree(api, tree)
    return [(int(entry["path"][:-5]), entry["sha"]) for entry in entries
            if entry["type"] == "blob" and re.fullmatch(r"[1-9][0-9]*\.json", entry["path"])]


def read_tree(api, tree):
    result = api.request(f"/repos/{REPO}/git/trees/{tree}")
    if result["truncated"]:
        raise RuntimeError("The registry tree was truncated. No partial list will be used.")
    return result["tree"]


def read_envelope(file):
    if file["encoding"] != "base64":
        raise ValueError("The registry file has an unsupported encoding.")
    return json.loads(base64.b64decode(file["content"]))


def verified_claim(envelope, uid):
    issued_code(envelope, uid)  # Checks the issuer signature, purpose, account, trail and serial.
    claim = json.loads(base64.b64decode(envelope["payload"], validate=True))
    if (type(claim["holderId"]) is not int or type(claim["issue"]) is not int or claim["issue"] < 1
            or not re.fullmatch(r"@[A-Za-z0-9][A-Za-z0-9_-]{0,99}", claim["holder"])
            or not isinstance(claim["earnedAt"], str) or not claim["earnedAt"]):
        raise ValueError(f"Malformed source claim for GitHub account {uid}.")
    return claim


def canonical(claim):
    return json.dumps(claim, sort_keys=True, separators=(",", ":")).encode("utf-8")


def existing_companion(api, path, uid, expected):
    try:
        entry = api.request(path + "?ref=main")
    except HTTPError as error:
        if error.code == 404:
            return False
        raise
    actual = verified_claim(read_envelope(entry), uid)
    if canonical(actual) != expected:
        raise ValueError(f"Existing edition-two companion conflicts with the original for account {uid}.")
    return True


def add_companion(api, uid, claim, artwork):
    version = claim.get("artVersion", 1)
    if claim["frontSHA256"] != artwork["front"] or claim["backSHA256"] != artwork[version]:
        raise ValueError(f"Artwork hashes disagree with the signed original for account {uid}.")
    if version == 2:
        return "already issued with edition two"

    expected = canonical({**claim, "artVersion": 2, "backSHA256": artwork[2]})
    target = f"/repos/{REPO}/contents/postcards/revisions/2/{uid}.json"
    content = None
    for attempt in range(5):
        if existing_companion(api, target, uid, expected):
            return "existing companion verified"
        if content is None:
            envelope = {"payload": base64.b64encode(expected).decode("ascii"),
                        "signature": signature(expected, check=False)}
            if canonical(verified_claim(envelope, uid)) != expected:
                raise ValueError("The new edition could not be verified against the published issuer key.")
            content = base64.b64encode((json.dumps(envelope, indent=2) + "\n").encode()).decode("ascii")
        try:
            # Omit sha so a competing creation can never turn into a replacement.
            api.request(target, "PUT", {"branch": "main", "content": content,
                        "message": f"Add edition two for existing Little Send-Off postcard {uid}"})
            return "companion created"
        except HTTPError as error:
            if error.code not in (409, 422, 500, 502, 503, 504):
                raise
        except (URLError, TimeoutError):
            # A lost response can mean the write already succeeded.
            pass
        if attempt < 4:
            time.sleep(1 + attempt)
    if existing_companion(api, target, uid, expected):
        return "existing companion verified"
    raise RuntimeError(f"Could not create the edition-two companion for account {uid}.")


def upgrade(api):
    artwork = {key: hashlib.sha256((ART / name).read_bytes()).hexdigest() for key, name in (
        ("front", "send-off-front.jpg"), (1, "send-off-back.jpg"), (2, "send-off-back-signed.jpg"))}
    counts = Counter()
    for uid, blob_sha in accounts(api):
        original = read_envelope(api.request(f"/repos/{REPO}/git/blobs/{blob_sha}"))
        if retired_through(original) is not None:
            print(f"Account {uid}: skipping retired postcard.")
            continue
        status = add_companion(api, uid, verified_claim(original, uid), artwork)
        counts[status] += 1
        print(f"Account {uid}: {status}.")
    print(f"Inspected {sum(counts.values())} issued postcards; added {counts['companion created']} companions.")


if __name__ == "__main__":
    if (os.environ.get("GITHUB_REPOSITORY") != REPO or os.environ.get("GITHUB_REF") != "refs/heads/main"
            or os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch"):
        raise SystemExit("Edition upgrades run only from a manual dispatch on the official main branch.")
    upgrade(GitHub(os.environ["GH_TOKEN"]))
