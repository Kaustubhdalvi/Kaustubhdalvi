# Confirm a paid biscuit

Each completed $1 USD payment, or its displayed INR equivalent, earns the visitor one point after you match it to an opted-in GitHub claim. Paid points are independent of the shared free visit.

1. Open the visitor’s **Claim a biscuit point** issue. Match its number to the payment note. If the visitor paid without a note, use the reference they sent privately to locate the transaction, then match the request to the payer shown in your account. For PayPal, for example, the payer can confirm their claim number from the email address on the transaction.
2. Check the incoming payment in your own PayPal account or UPI bank history. Confirm the recipient, completed status, currency and gross amount. Use **$1.00 USD** for PayPal and the INR amount quoted when the visitor paid for UPI. Use the transaction ID from your account for PayPal or the bank’s UPI reference number (UTR/RRN) for UPI.
3. From the profile repository, sign in to the GitHub CLI as the repository owner. Run the appropriate command, replacing `123` with the claim number.

   ```sh
   python3 scripts/confirm_biscuit.py 123 paypal
   ```

   ```sh
   python3 scripts/confirm_biscuit.py 123 upi
   ```

4. Enter the transaction reference at the private prompt. The command records a keyed fingerprint of the reference in the repository. GitHub Actions refreshes the profile leaderboard after the record is saved. Repeating the confirmation for the same payment earns no further points.

### Move to another computer

The first confirmation creates a private key at `~/.config/kaustubhdalvi-biscuits/receipt.key`, or under `$XDG_CONFIG_HOME` if set. Save a private backup. To confirm payments on another computer, restore the same key at that path with file permissions `0600`. The original key lets the tool recognize previously credited transactions.
