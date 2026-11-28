"""Award a point after checking a settled payment in the recipient's own account."""

import argparse
import base64
import getpass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import warnings
from urllib.parse import quote

from community import BISCUIT_LEDGER, biscuit_claim, biscuit_counts


REPOSITORY = "Kaustubhdalvi/Kaustubhdalvi"
CLAIM_QUERY = """
query VerifyClaim($number:Int!) {
  viewer { id }
  repository(owner:"Kaustubhdalvi",name:"Kaustubhdalvi") {
    owner { id }
    defaultBranchRef { name }
    issue(number:$number) {
      id number title body lastEditedAt
      editor { ... on User { id } }
      author { __typename ... on User { id } }
      transfers:timelineItems(first:1,itemTypes:[TRANSFERRED_EVENT]) { totalCount }
      timelineItems(first:1,itemTypes:[RENAMED_TITLE_EVENT]) { nodes { ... on RenamedTitleEvent { previousTitle } } }
    }
  }
}
"""


def api(endpoint, payload=None, method=None):
    args = ["gh", "api", endpoint]
    if method:
        args.extend(["--method", method])
    if payload is not None:
        args.extend(["--input", "-"])
    result = subprocess.run(args, input=json.dumps(payload) if payload is not None else None,
                            capture_output=True, text=True, timeout=60)
    if result.returncode:
        if method == "PUT" and "HTTP 409" in result.stderr:
            raise FileExistsError("Another credit was recorded concurrently.")
        raise RuntimeError(result.stderr.strip() or "GitHub request failed.")
    response = json.loads(result.stdout)
    if response.get("errors"):
        raise RuntimeError("GitHub could not retrieve the opt-in issue.")
    return response


def read_key(key_path, existing_tag):
    if not key_path.is_file():
        if existing_tag:
            raise ValueError(f"Restore the original receipt.key at {key_path} from your private backup.")
        key_path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            with os.fdopen(os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as output:
                output.write(secrets.token_bytes(32))
        except FileExistsError:
            pass
    key = key_path.read_bytes()
    if len(key) != 32:
        raise ValueError(f"Invalid receipt key. Restore the original {key_path}.")
    tag = hmac.new(key, b"biscuit-receipt-key-v1", hashlib.sha256).hexdigest()
    if existing_tag and not hmac.compare_digest(existing_tag, tag):
        raise ValueError(f"This key does not match the ledger. Restore the original {key_path}.")
    return key, tag


def receipt_fingerprint(key, provider, reference):
    canonical = re.sub(r"[\s-]+", "", reference.strip()).upper()
    if not re.fullmatch(r"[0-9]+" if provider == "upi" else r"[A-Z0-9]+", canonical):
        raise ValueError("Enter the merchant's PayPal transaction ID or the bank's numeric UPI reference.")
    return hmac.new(key, (provider + "/" + canonical).encode("ascii"), hashlib.sha256).hexdigest()


def confirm(number, provider, key_path):
    data = api("graphql", {"query": CLAIM_QUERY, "variables": {"number": number}})["data"]
    repository = data["repository"]
    if data["viewer"]["id"] != repository["owner"]["id"]:
        raise ValueError("Use gh with the repository owner's account.")
    issue = repository["issue"]
    claim = biscuit_claim(issue) if issue else None
    if not claim or (issue["lastEditedAt"] and (issue.get("editor") or {}).get("id") != claim[2]):
        raise ValueError("This issue must be an opted-in biscuit claim created or edited by the visitor.")
    branch = repository["defaultBranchRef"]["name"]
    endpoint = f"repos/{REPOSITORY}/contents/{BISCUIT_LEDGER}"
    fingerprint = None
    for attempt in range(3):
        snapshot = api(endpoint + "?ref=" + quote(branch, safe=""))
        ledger = json.loads(base64.b64decode(snapshot["content"]))
        biscuit_counts(ledger)
        key, tag = read_key(key_path, ledger["key_tag"])
        if fingerprint is None:
            print(f"Confirming a settled {provider.upper()} biscuit payment for issue #{number}.", file=sys.stderr)
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                reference = getpass.getpass("Merchant transaction ID (UPI: bank UTR/RRN), hidden: ")
            fingerprint = receipt_fingerprint(key, provider, reference)
        existing = ledger["receipts"].get(fingerprint)
        if existing == list(claim):
            print(f"This payment already has one point recorded for issue #{number}.")
            return
        if existing is not None:
            raise ValueError(f"This payment was already credited to issue #{existing[0]}.")
        ledger["key_tag"] = tag
        ledger["receipts"][fingerprint] = list(claim)
        content = json.dumps(ledger, sort_keys=True, indent=2) + "\n"
        try:
            api(endpoint, {"message":f"Credit verified biscuit payment for issue #{number}",
                           "sha":snapshot["sha"], "branch":branch,
                           "content":base64.b64encode(content.encode()).decode()}, method="PUT")
        except FileExistsError:
            if attempt < 2:
                continue
            raise
        print(f"Recorded one point for issue #{number}. The profile workflow will refresh the leaderboard.")
        return


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("issue", type=int, help="public GitHub issue number of the opted-in claim")
    parser.add_argument("provider", choices=("paypal", "upi"))
    args = parser.parse_args()
    if not sys.stdin.isatty():
        parser.exit(1, "Run this command in a terminal so the payment reference can be entered privately.\n")
    config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    try:
        confirm(args.issue, args.provider, config / "kaustubhdalvi-biscuits" / "receipt.key")
    except getpass.GetPassWarning:
        parser.exit(1, "A private terminal prompt is required.\n")
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
