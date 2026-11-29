"""Confirm a settled custom bowl, $5 yard stamp or legacy $1 biscuit."""

import argparse
import base64
import csv
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction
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
from urllib.request import urlopen

from bowl_stamp_art import EDITIONS, render_golden_stamp, render_stamp
from community import BISCUIT_LEDGER, BOWL_PRODUCT, NAME, biscuit_claim, biscuit_counts


REPOSITORY = "Kaustubhdalvi/Kaustubhdalvi"
API_ROOT = f"repos/{REPOSITORY}"
STAMP_PAGE = "https://kaustubhdalvi.github.io/Kaustubhdalvi/bowl-stamp.html"
CLAIM_QUERY = """
query VerifyClaim($number:Int!) {
  viewer { id }
  repository(owner:"Kaustubhdalvi",name:"Kaustubhdalvi") {
    owner { id }
    defaultBranchRef { name }
    issue(number:$number) {
      id number title body lastEditedAt
      editor { ... on User { id } }
      author { __typename ... on User { id login databaseId } }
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
        if method == "PATCH" and ("HTTP 409" in result.stderr or "HTTP 422" in result.stderr):
            raise FileExistsError("The branch moved or rejected the update. No partial credit was published.")
        if payload is None and method is None and "HTTP 404" in result.stderr:
            raise FileNotFoundError("The requested repository path does not exist at this revision.")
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


def matches_inr_quote(usd, amount, day, *, historic_stamp=False):
    """Replay the two checkout sources for the selected ECB publication date."""
    def matches(numerator, denominator=1):
        if numerator <= 0 or denominator <= 0:
            return False
        # Checkout multiplies exact rates by USD cents and rounds once to INR paise.
        paise = Fraction(usd) * 100 * Fraction(numerator) / Fraction(denominator)
        whole, remainder = divmod(paise.numerator, paise.denominator)
        if whole + (2 * remainder >= paise.denominator) == amount * 100:
            return True
        if historic_stamp:
            previous = float(numerator) / float(denominator) * float(usd)
            return Decimal(str(previous)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) == amount
        return False

    frankfurter = f"https://api.frankfurter.dev/v2/rates?date={day}&base=USD&quotes=INR&providers=ECB"
    try:
        with urlopen(frankfurter, timeout=12) as response:
            rates = json.load(response, parse_float=Decimal)
        if any(r["base"] == "USD" and r["quote"] == "INR" and r["date"] == day and matches(r["rate"])
               for r in rates):
            return True
    except (OSError, ValueError, KeyError, TypeError, ArithmeticError):
        pass
    ecb = ("https://data-api.ecb.europa.eu/service/data/EXR/D.USD+INR.EUR.SP00.A"
           f"?startPeriod={day}&endPeriod={day}&detail=dataonly&format=csvdata")
    try:
        with urlopen(ecb, timeout=12) as response:
            rows = csv.DictReader(response.read().decode("utf-8-sig").splitlines())
            rates = {r["KEY"]: Decimal(r["OBS_VALUE"]) for r in rows if r["TIME_PERIOD"] == day}
        return matches(rates["EXR.D.INR.EUR.SP00.A"], rates["EXR.D.USD.EUR.SP00.A"])
    except (OSError, ValueError, KeyError, TypeError, ArithmeticError, csv.Error):
        return False


def verify_settlement(provider, usd, *, custom=False):
    currency = "USD" if provider == "paypal" else "INR"
    entered = input(f"After matching the payer, claim and recipient, enter the settled gross from your "
                    f"merchant account as {currency} 0.00: ").strip().upper()
    match = re.fullmatch(r"(USD|INR) ([0-9]{1,15}(?:\.[0-9]{1,2})?)", entered)
    if not match or match[1] != currency or Decimal(match[2]) <= 0:
        raise ValueError(f"Expected a positive settled gross amount in {currency}.")
    amount = Decimal(match[2])
    if provider == "paypal":
        if amount != usd:
            raise ValueError(f"This claim requires a settled USD {usd:.2f} payment.")
        return
    if not custom and usd == 1:
        # Older biscuit checkouts did not include the quote date in the payment note.
        quoted = input("Verified INR total quoted for this $1 biscuit at checkout, in rupees: ").strip()
        if not re.fullmatch(r"[0-9]{1,9}(?:\.[0-9]{1,2})?", quoted) or Decimal(quoted) != amount:
            raise ValueError("The settled INR amount must match the original biscuit checkout quote.")
        return
    paid_on = date.fromisoformat(input("UPI payment date from your bank (YYYY-MM-DD): ").strip())
    quoted_on = date.fromisoformat(input("ECB quote date shown for this payment (YYYY-MM-DD): ").strip())
    if paid_on > datetime.now(timezone.utc).date() or not 0 <= (paid_on - quoted_on).days <= 5:
        raise ValueError("The quote date must be within five days before or on the payment date.")
    if not matches_inr_quote(usd, amount, quoted_on.isoformat(), historic_stamp=not custom and usd == 5):
        raise ValueError(f"Could not match the received INR amount to the published USD {usd:.2f} quote for {quoted_on}.")


def read_content(path, ref):
    response = api(f"{API_ROOT}/contents/{path}?ref={quote(ref, safe='')}")
    if response.get("encoding") != "base64":
        # Contents API omits bytes for files over 1 MiB; the immutable blob still has them.
        response = api(f"{API_ROOT}/git/blobs/{response['sha']}")
    if response.get("encoding") != "base64":
        raise ValueError(f"Could not read {path} at the confirmed repository revision.")
    return base64.b64decode(response["content"])


def new_stamp_files(stem, record, jpeg, faces, tip):
    front, back = faces
    issued = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    record.update(issuer="@Kaustubhdalvi", issuedAt=issued,
                  artSHA256=hashlib.sha256(jpeg).hexdigest(), svgSHA256=hashlib.sha256(front).hexdigest(),
                  backSHA256=hashlib.sha256(back).hexdigest())
    files = {stem + ".json": json.dumps(record, indent=2) + "\n",
             stem + ".svg": front.decode("utf-8"), stem + "-back.svg": back.decode("utf-8")}
    for path in files:
        try:
            api(f"{API_ROOT}/contents/{path}?ref={quote(tip, safe='')}")
        except FileNotFoundError:
            continue
        raise ValueError(f"An issued file already exists at {path}. Restore the matching ledger before confirming.")
    return files


def stamp_files(claim, login, tip):
    number, _, holder_id, edition = claim
    holder = "@" + login
    serial = f"YARD-STAMP-{number}"
    record = {"format": "yard.stamp.v1", "serial": serial, "edition": edition, "holder": holder,
              "holderId": holder_id, "claim": number}
    jpeg = read_content(f"docs/stamps/{edition}.jpg", tip)
    return new_stamp_files(f"docs/stamps/issued/{number}", record, jpeg, render_stamp(edition, holder, serial, jpeg), tip)


def golden_receipt(receipt):
    return len(receipt) == 5 and receipt[3] == BOWL_PRODUCT and Decimal(receipt[4]) > 20


def numeric_account(uid, login, node_id):
    if uid is None:
        # Tie any REST fallback back to the immutable author of the authenticated issue.
        user = api(f"users/{quote(login, safe='')}")
        if user.get("node_id") != node_id:
            raise ValueError("GitHub could not match the stamp holder to the original claim.")
        uid = user.get("id")
    if type(uid) is not int or not 0 < uid <= 9007199254740991:
        raise ValueError("GitHub did not return a valid numeric account ID for the stamp holder.")
    return uid


def golden_files(uid, login, node_id, receipts, tip):
    stem = f"docs/stamps/golden/{uid}"
    identity = {"format": "yard.golden-stamp.v1", "serial": f"YARD-GOLD-{uid}",
                "edition": "golden-bowl", "holderId": uid}
    try:
        record = json.loads(read_content(stem + ".json", tip))
    except FileNotFoundError:
        holder = "@" + login
        jpeg = read_content("docs/stamps/golden-bowl.jpg", tip)
        return new_stamp_files(stem, {**identity, "holder": holder}, jpeg,
                               render_golden_stamp(holder, identity["serial"], jpeg), tip)
    # A GitHub username can change; the original signed-in account keeps its printed edition.
    if (not isinstance(record, dict) or any(record.get(k) != v for k, v in identity.items())
            or type(record.get("holderId")) is not int
            or not isinstance(record.get("holder"), str) or not re.fullmatch(r"@" + NAME.pattern, record["holder"])
            or record.get("issuer") != "@Kaustubhdalvi"
            or not re.fullmatch(r"[0-9a-f]{64}", str(record.get("artSHA256", "")))
            or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", str(record.get("issuedAt", "")))
            or not any(row[2] == node_id and golden_receipt(row) for row in receipts.values())):
        raise ValueError("The existing Golden Bowl does not match this account's confirmed ledger history.")
    for suffix, field in ((".svg", "svgSHA256"), ("-back.svg", "backSHA256")):
        if hashlib.sha256(read_content(stem + suffix, tip)).hexdigest() != record.get(field):
            raise ValueError("The issued Golden Bowl artwork does not match its record.")
    return {}


def publish_credit(branch, tip, files, message):
    parent = api(f"{API_ROOT}/git/commits/{tip}")
    entries = [{"path": path, "type": "blob", "mode": "100644", "content": data} for path, data in files.items()]
    tree = api(f"{API_ROOT}/git/trees", {"base_tree": parent["tree"]["sha"], "tree": entries})
    commit = api(f"{API_ROOT}/git/commits", {"message": message, "parents": [tip], "tree": tree["sha"]})
    api(f"{API_ROOT}/git/refs/heads/{quote(branch, safe='/')}", {"sha": commit["sha"], "force": False}, method="PATCH")


def verified_claim(number):
    data = api("graphql", {"query": CLAIM_QUERY, "variables": {"number": number}})["data"]
    repository = data["repository"]
    if data["viewer"]["id"] != repository["owner"]["id"]:
        raise ValueError("Use gh with the repository owner's account.")
    issue = repository["issue"]
    claim = biscuit_claim(issue) if issue else None
    if (not claim or not NAME.fullmatch(issue["author"].get("login") or "")
            or (issue["lastEditedAt"] and (issue.get("editor") or {}).get("id") != claim[2])):
        raise ValueError("This issue must be an opted-in payment claim created or edited by the visitor.")
    author = issue["author"]
    return claim, author["login"], issue["lastEditedAt"], repository["defaultBranchRef"]["name"], author.get("databaseId")


def confirm(number, provider, key_path):
    snapshot = verified_claim(number)
    claim, login, _, branch, uid = snapshot
    stamp = len(claim) == 4
    custom = len(claim) == 5
    product = EDITIONS[claim[3]] if stamp else ("custom bowl" if custom else "biscuit")
    points = 5 if stamp else 1
    usd = Decimal(claim[4]) if custom else Decimal(points)
    fingerprint = None
    verified = False
    for attempt in range(3):
        tip = api(f"{API_ROOT}/git/ref/heads/{quote(branch, safe='/')}")["object"]["sha"]
        ledger = json.loads(read_content(BISCUIT_LEDGER, tip))
        counts = biscuit_counts(ledger)
        key, tag = read_key(key_path, ledger["key_tag"])
        if fingerprint is None:
            print(f"Checking {product} (USD {usd:.2f}) for @{login}, claim #{number}.", file=sys.stderr)
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                reference = getpass.getpass("Merchant transaction ID (UPI: bank UTR/RRN), hidden: ")
            fingerprint = receipt_fingerprint(key, provider, reference)
        existing = ledger["receipts"].get(fingerprint)
        already_credited = existing is not None
        if already_credited and existing != list(claim) and not (custom and existing[:4] == list(claim[:4])):
            raise ValueError(f"This payment was already credited to issue #{existing[0]}.")
        golden = golden_receipt(existing if already_credited else claim)
        if already_credited and not golden:
            print(f"This payment was already credited for issue #{number}.")
            if stamp:
                print(f"{STAMP_PAGE}?claim={number}")
            return
        if stamp and any(credited[0] == number for credited in counts):
            raise ValueError("This stamp claim is already fulfilled. Open a separate claim for each purchase.")
        if not already_credited and not verified:
            verify_settlement(provider, usd, custom=custom)
            verified = True
        if verified_claim(number) != snapshot:
            raise ValueError("The claim changed during confirmation. Recheck the visitor, design and payment before retrying.")
        files = stamp_files(claim, login, tip) if stamp else {}
        if golden:
            uid = numeric_account(uid, login, claim[2])
            files = golden_files(uid, login, claim[2], ledger["receipts"], tip)
        if not already_credited:
            ledger["key_tag"] = tag
            ledger["receipts"][fingerprint] = list(claim)
            files[BISCUIT_LEDGER] = json.dumps(ledger, sort_keys=True, indent=2) + "\n"
        try:
            if files:
                message = ("Issue Golden Bowl for an existing credit" if already_credited
                           else f"Credit confirmed {product} payment for issue #{number}")
                publish_credit(branch, tip, files, message)
        except FileExistsError:
            if attempt < 2:
                continue
            raise
        if already_credited:
            print(f"This payment was already credited for issue #{number}.")
        else:
            print(f"Recorded {points} leaderboard point{'s' if stamp else ''} for issue #{number}.")
        if stamp:
            print(f"{STAMP_PAGE}?claim={number}")
        if golden:
            print(f"{STAMP_PAGE}?gold={uid}")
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
