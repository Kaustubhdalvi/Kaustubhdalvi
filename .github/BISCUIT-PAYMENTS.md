# Confirm a bowl or stamp payment

Each settled payment earns credit after you match it to an opted-in GitHub claim. The shared free visit has its own 12-hour timer.

| Claim | Price | On confirmation |
| --- | --- | --- |
| Claim a custom bowl | The chosen USD amount or its quoted INR equivalent | One point per confirmed payment. The account’s first single custom bowl over USD 20.00 also earns the Golden Bowl |
| Claim a biscuit point | USD 1.00 or its quoted INR equivalent | One leaderboard point |
| Claim a yard stamp | USD 5.00 or its quoted INR equivalent | The selected personal stamp and five leaderboard points |

1. Open the visitor’s claim. For a custom bowl, check the posted USD amount. For a stamp, check the selected edition. Match the claim number to the **Bowl #123**, **Stamp #123** or older **Biscuit #123** payment note. An existing $1 biscuit claim can use a **Bowl #123** note for a $1 payment. If the visitor paid without a note, use the reference they sent privately to locate the transaction, then match the request to the payer shown in your account. For PayPal, the payer can confirm their claim number from the email address on the transaction.
2. Check the incoming payment in your own PayPal account or UPI bank history. Confirm the recipient, completed status, currency and gross amount. Use the merchant transaction ID from that account for PayPal or the bank’s UPI reference (UTR/RRN) for UPI.
3. From the profile repository, sign in to the GitHub CLI as the repository owner. Run the appropriate command, replacing `123` with the claim number.

   ```sh
   python3 scripts/confirm_biscuit.py 123 paypal
   ```

   ```sh
   python3 scripts/confirm_biscuit.py 123 upi
   ```

4. Enter the transaction reference at the private prompt. Check the item, amount and GitHub username displayed by the command, then enter the settled gross amount with its currency, such as `USD 3.25`. For a custom bowl or stamp paid with UPI, enter the bank payment date and the ECB reference date from checkout. For a missing note, the visitor can supply the reference date privately. The command recomputes the INR price using the historical checkout rate. If the rate cannot be confirmed, retry when the rate service is available. For a legacy $1 UPI biscuit claim, enter its verified original INR checkout total. Older biscuit claims do not require a quote date.
5. A stamp confirmation publishes both sides of the personalized stamp, its verification record and the ledger credit in one commit. Share the public link printed for the buyer, such as [the stamp for claim #123](https://kaustubhdalvi.github.io/Kaustubhdalvi/bowl-stamp.html?claim=123). GitHub Actions refreshes the profile leaderboard after the ledger changes. One stamp claim covers one payment. A second purchase needs its own claim.

Each settled transaction has one keyed fingerprint across all three claim types. If a confirmation is interrupted, rerun it with the same reference. A completed confirmation returns its existing result. The payment ledger records the fingerprint and public GitHub claim identity, plus the edition for a stamp or the confirmed USD amount for a custom bowl.

For the Golden Bowl, use the single, confirmed USD amount from the custom bowl claim. USD 20.01 qualifies. USD 20.00, accumulated smaller bowls and the $5 shop stamps do not. The normal confirmation publishes the Golden Bowl and its one-point receipt together. Send the member the printed link ending in `?gold=` and their numeric GitHub account ID. Repeat qualifying bowls each earn one point and return that same collectible. Its public faces and verification record carry the GitHub identity and serial. The payment amount stays off the stamp.

For an older qualifying receipt confirmed before this edition existed, rerun the same confirmation with its original merchant reference. The issuer can add the missing stamp using the recorded amount without adding another point.

### Move to another computer

The first confirmation creates a private key at `~/.config/kaustubhdalvi-biscuits/receipt.key`, or under `$XDG_CONFIG_HOME` if set. Save a private backup. To confirm payments on another computer, restore the same key at that path with file permissions `0600`. The original key lets the tool recognize previously credited transactions.
