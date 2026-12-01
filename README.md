# SpendX v5.1

SpendX is a free, public [Scriptable](https://scriptable.app/) budget widget for iPhone. The code can live in a public GitHub repository, while all private transaction data stays in **iCloud Drive → Scriptable** on your iPhone.

## What v5.1 fixes

- Replaces the unreliable Scriptable **Run Script** automation with an inbox file.
- Message and Email automations append alerts to `spendcap_inbox.txt` using Apple's **Append to Text File** action.
- SpendX reads, imports and clears the processed inbox when the widget refreshes or SpendX opens.
- Correctly carries a previous month's positive or negative closing balance into the next month.
- Keeps existing `expenses.txt` data, including November history.
- Renames the Scriptable script and Home Screen widget to **SpendX**.

## Included features

- ₹40,000 default monthly base cap and ₹14,000 rent reserve, both editable.
- Positive and negative month-to-month carry-forward.
- Medium, small and large Scriptable widget support.
- Main balance, adjusted cap, amount spent, carry-in, daily allowance and last captured transaction.
- Green/amber/red daily-allowance status.
- Direct widget taps for **Add**, **History**, **Review**, and the last transaction.
- Manual expense and refund entry with historical dates.
- Paste/import bank alerts and pipe-, tab-, semicolon- or CSV-style statement rows.
- Duplicate protection.
- Every transaction can be forced in, excluded, treated as a refund/credit, returned to automatic rules, edited, duplicated or permanently deleted.
- Unknown financial alerts remain under **Needs review** and do not change the budget until classified.
- Failed/declined alerts, OTPs and obvious payment reminders are not booked as completed spending.
- Recognizable credit-card bill payments are retained in history but excluded to avoid double-counting.
- Existing `financex_rules.json` include/exclude/refund keywords are retained.

## Privacy

The GitHub repository contains only code and documentation. The loader downloads only `SpendX.js`. It never uploads or reads transaction data.

Private files remain in **iCloud Drive → Scriptable**:

- `expenses.txt` — transaction history, including November
- `financex_rules.json` — keyword rules
- `spendcap_settings.json` — cap, rent and carry overrides
- `spendcap_inbox.txt` — temporary Shortcut inbox

Do not upload those four files to GitHub.

---

# Part 1 — Create the public GitHub repository on iPhone

1. Download and unzip the supplied `SpendX-v5.1-GitHub-Repo.zip` in the iPhone **Files** app. Tapping a ZIP once creates an unzipped folder.
2. In Safari, sign in to GitHub.
3. Open `https://github.com/new`.
4. Repository name: **SpendX**.
5. Visibility: **Public**.
6. Leave **Add a README**, `.gitignore`, and license initialization unchecked because those files are already in this package.
7. Tap **Create repository**.
8. On the empty-repository page, tap **uploading an existing file**.
9. Tap **choose your files** and select these five files from the unzipped folder:
   - `SpendX.js`
   - `SpendX-Loader.js`
   - `README.md`
   - `CHANGELOG.md`
   - `LICENSE`
10. Commit message: `Add SpendX v5.1`.
11. Tap **Commit changes**.
12. Confirm the branch shown by GitHub is `main` and that `SpendX.js` opens normally.

If your repository name or branch differs, use those exact values in the loader.

---

# Part 2 — Install SpendX in Scriptable

## A. Prepare the loader

1. In your GitHub repository, open `SpendX-Loader.js`.
2. Tap the **Raw** button.
3. Select and copy the short loader code.
4. Open **Scriptable**.
5. Tap **+** to create a new script.
6. Name it **SpendX Loader**.
7. Paste the loader code.
8. Replace:

   ```javascript
   const GITHUB_USER = "YOUR_GITHUB_USERNAME";
   ```

   with your actual GitHub username. Keep the quotation marks.
9. If the repository is not named `SpendX`, replace the `REPOSITORY` value too.
10. Tap **Done**.
11. Run **SpendX Loader** once.
12. Approve network/iCloud access if iOS asks.
13. Wait for **SpendX installed**.

The loader creates or updates `iCloud Drive/Scriptable/SpendX.js`. If SpendX already exists, it backs up only the previous code. It does not alter `expenses.txt`, rules, settings or the inbox.

## B. Verify November before deleting the old script

1. Keep the old **Spend Cap** script temporarily.
2. In Scriptable, run **SpendX**.
3. Tap **Past months**.
4. Open **November 2026**.
5. Confirm the previous transactions are visible.
6. Return to the SpendX home menu.
7. Confirm December's adjusted cap reflects November's closing balance:

   ```text
   December adjusted cap = ₹40,000 + November closing balance
   ```

   Example: if a month closed at `−₹2,000`, the next month's adjusted cap must be `₹38,000`.
8. Only after those checks pass, delete the old **Spend Cap** script if you no longer want it. Do **not** delete any `.txt` or `.json` data file.

If November is not visible, stop. Do not delete the old script or data files. Confirm that `expenses.txt` is in **iCloud Drive → Scriptable**.

---

# Part 3 — Prepare the inbox file

1. Run **SpendX** once. This creates `spendcap_inbox.txt` automatically.
2. Open **Files → iCloud Drive → Scriptable**.
3. Confirm `spendcap_inbox.txt` exists.
4. Do not place the inbox in the GitHub repository.

Each automation must append a complete marked block. SpendX uses the end marker to keep multi-line email content together:

```text
@@SPENDCAP_SMS@@
[Message variable]
@@END_SPENDCAP@@
```

For email use `@@SPENDCAP_EMAIL@@` instead of `@@SPENDCAP_SMS@@`.

---

# Part 4 — Rebuild Message automation 1

This replaces the old Scriptable **Run Script** action.

1. Open **Shortcuts → Automation**.
2. Delete the old **Message** automation after noting its sender/filter if needed.
3. Tap **+ → Message**.
4. Set **Message Contains** to `debited`.
5. Choose **Run Immediately**. Turn notification/confirmation off if iOS offers those switches.
6. Tap **Next** or **New Blank Automation**.
7. Add a **Text** action.
8. Enter three lines:

   ```text
   @@SPENDCAP_SMS@@
   [Message]
   @@END_SPENDCAP@@
   ```

9. For `[Message]`, do not type the brackets. Place the cursor on line 2, tap **Select Variable**, and insert the blue **Message** variable from the automation trigger.
10. Add Apple's **Append to Text File** action. On some iOS versions it is labelled **Append to File**; use the Apple Files action, not a third-party action.
11. Set the text/input to the output of the **Text** action.
12. Choose **iCloud Drive → Scriptable → spendcap_inbox.txt** as the destination.
13. Turn **Make New Line** on if that option appears.
14. Turn **Ask Where to Save** off if that option appears.
15. Save the automation.

The finished automation must contain only:

```text
When a message contains “debited”
→ Text (start marker + Message variable + end marker)
→ Append Text to spendcap_inbox.txt
```

There must be no Scriptable **Run Script** action.

---

# Part 5 — Rebuild Message automation 2

1. In **Shortcuts → Automation**, delete the old **Message 2** automation.
2. Create **+ → Message**.
3. Set **Message Contains** to:

   ```text
   spent on Bandhan Bank Credit Card
   ```

4. Choose **Run Immediately**.
5. Add the same **Text** block:

   ```text
   @@SPENDCAP_SMS@@
   [Message variable]
   @@END_SPENDCAP@@
   ```

6. Add **Append to Text File** / **Append to File**.
7. Append the Text output to **iCloud Drive → Scriptable → spendcap_inbox.txt**.
8. Turn **Make New Line** on and **Ask Where to Save** off when shown.
9. Save.

---

# Part 6 — Rebuild the Email automation

1. In **Shortcuts → Automation**, delete the old **Email** automation.
2. Create **+ → Email**.
3. Choose the transaction-alert email account.
4. Set **Subject Contains** to:

   ```text
   Transaction Alert For Your Bandhan Bank Credit Card
   ```

5. Choose **Run Immediately**.
6. Add a **Text** action containing:

   ```text
   @@SPENDCAP_EMAIL@@
   [Email variable]
   @@END_SPENDCAP@@
   ```

7. Insert the blue **Email** variable from the trigger on line 2. Do not type `[Email variable]` literally.
8. Add **Append to Text File** / **Append to File**.
9. Append the Text output to **iCloud Drive → Scriptable → spendcap_inbox.txt**.
10. Turn **Make New Line** on and **Ask Where to Save** off when shown.
11. Save.

If your iOS version converts the Email variable to only a subject and the amount is in the body, insert a **Get Details of Email** action before Text, select **Body**, and place that Body variable on line 2 instead.

---

# Part 7 — Test capture safely

## File test

1. Trigger Message automation 1 with a test message such as:

   ```text
   INR 123 debited at Test Merchant on 01/12/2026 12:30
   ```

2. Wait a few seconds.
3. Open **Files → iCloud Drive → Scriptable → spendcap_inbox.txt**.
4. Confirm the marked test block is present.
5. Open **SpendX** in Scriptable.
6. SpendX processes the inbox, adds the transaction and removes only the processed content.
7. Open **Current month history** and confirm `₹123 · Test Merchant` appears.
8. Open the transaction and **Delete permanently** so the test does not affect the budget.

## Carry-forward test

1. Open **SpendX → Past months → November 2026**.
2. Note November's closing balance.
3. Return to December.
4. Confirm:

   ```text
   December carry-in = November closing balance
   December adjusted cap = ₹40,000 + carry-in
   ```

If those values do not match, use **Rules & settings → Set current month carry-in override** as a temporary correction, but first check that all November entries have the correct dates and classifications.

## Important refresh behavior

Shortcuts only appends the alert. SpendX processes it the next time:

- SpendX opens in Scriptable, or
- iOS refreshes the Home Screen widget.

Home Screen widget refresh timing is controlled by iOS and may be delayed. For immediate processing, tap the widget to open SpendX.

---

# Part 8 — Add the SpendX widget to the Home Screen

1. Long-press an empty area on the iPhone Home Screen.
2. Tap **Edit → Add Widget** or the **+** button.
3. Search for **Scriptable**.
4. Choose **Medium** size for the full SpendX layout. Small works but has fewer direct tap areas.
5. Tap **Add Widget**.
6. Long-press the new widget and tap **Edit Widget**.
7. Set **Script** to **SpendX**.
8. Leave **When Interacting** at its default unless your Scriptable version asks otherwise.
9. Tap outside the widget to save.
10. Open SpendX once, return to the Home Screen, and wait for iOS to refresh.

Widget taps:

- Main balance → current history
- Last captured transaction → that transaction's action menu
- **+ ADD** → manual add/import
- **HISTORY** → current month
- **REVIEW** → unclassified alerts

---

# Capture coverage and limitations

SpendX can parse alerts from many banks, accounts, cards, UPI, ATM, IMPS, NEFT and RTGS, but it can only receive alerts that match an enabled Shortcuts automation.

The three automations above cover the existing `debited`, Bandhan-card SMS and Bandhan-card email flows. To broaden capture, clone Message automation 1 and use separate triggers for:

- `credited`
- `spent`
- `paid`
- `withdrawn`
- `refund`
- `reversed`

Every clone must append the same marked block to the same inbox. Duplicate alerts are de-duplicated.

SpendX cannot capture:

- a transaction that produces no SMS or email;
- a bank-app push notification that Shortcuts cannot read;
- cash spending unless added manually;
- an alert that does not match any Shortcuts trigger.

Do not use overly broad email automation rules on a busy mailbox unless you are comfortable appending unrelated messages. SpendX rejects obvious non-transactions, but narrow transaction-alert subjects are safer.

---

# Updating SpendX later

1. Update `SpendX.js` in the GitHub repository.
2. Run **SpendX Loader** in Scriptable.
3. The loader downloads the latest `main/SpendX.js` and backs up the previous SpendX code.
4. Data files remain unchanged.

# License

MIT — see `LICENSE`.
