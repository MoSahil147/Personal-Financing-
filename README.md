# Personal Finance Tracker

A private, password-gated finance tracker. Log income/expenses by typing
plain sentences into a chat bar ("spent 85 on vegetables"); Groq parses and
categorizes each entry (Need / Want / Luxury), Supabase stores it, and the
dashboard shows monthly + yearly charts, budget alerts, and reminders.

## Structure

- `backend/` — Express API on Render. Holds all secrets (password, JWT
  secret, Supabase service key, Groq key) as environment variables. Never
  commit `backend/.env`.
- `frontend/` — static site on Netlify. No secrets here — it just calls the
  backend.

## Setup

### 1. Supabase
1. Create a project at supabase.com.
2. Open the SQL editor and run `backend/schema.sql`.
   Then run `backend/migrations/2026-09-24-budget-boxes.sql` (budget boxes).
   Then run the remaining migration files in date order through
   `backend/migrations/2026-11-16-pocket-allocation-modes.sql`.
   `2026-11-13-bank-accounts.sql` creates two account-specific box sets, copies
   the existing box balances/settings/history to the primary account, and
   starts the secondary account at zero. `2026-11-14-sub-boxes.sql` adds
   pockets. `2026-11-16-pocket-allocation-modes.sql` adds an optional
   fixed-target pocket split mode. The new migration is additive and contains
   no personal allocation values. Account display names live in Supabase, not
   in this repo.
   Run it before deploying the matching backend/frontend changes.
3. Grab your Project URL and `service_role` key (Settings → API).
4. Seed your real starting bank balance (never commit this number to git —
   run it directly in the Supabase SQL editor, or use the app's PUT
   `/api/settings/bank-balance` endpoint once deployed):
   ```sql
   update settings set bank_balance = <your balance> where id = 'main';
   ```

### 2. Groq
1. Create an API key at console.groq.com.

### 3. Backend (Render)
1. Copy `backend/.env.example` to `backend/.env` locally for testing, or set
   the same variables directly in Render's dashboard for deployment:
   - `APP_PASSWORD` — the password you'll type to open the website (choose
     your own; it is never stored in code)
   - `JWT_SECRET` — any long random string
   - `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`
   - `GROQ_API_KEY`, `GROQ_MODEL` (defaults to `llama-3.3-70b-versatile`)
2. Deploy: Root directory `backend/`, build command `npm install`, start
   command `npm start`.
3. Locally: `cd backend && npm install && npm start` (runs on port 4000).

### 4. Frontend (Netlify)
1. Edit `frontend/config.js` and set `window.API_BASE_URL` to your deployed
   Render URL (e.g. `https://your-app.onrender.com`).
2. Deploy the `frontend/` folder to Netlify (drag-and-drop or connect the
   repo with publish directory `frontend`).

## Using it

- Open the site → enter the password you set as `APP_PASSWORD`.
- Set budgets first via the API (or we can add a small settings UI later),
  e.g. category `groceries` with a limit, or `overall` for a whole-month cap.
- Type entries into the chat bar at the bottom; confirm/edit the parsed
  suggestion before it saves, including which bank account and box it uses.
  Salary income defaults to the secondary account and is split into that
  account's boxes by their percentages; the primary account's boxes remain separate.
- Use the two My Boxes sections to see each account's allocations independently.
  "Move between boxes" supports both within-account moves and transfers from
  a box in one account to a box in the other. Enter the bank's transfer fee
  separately (use 0 when there is none); a nonzero fee is logged as an expense.
- Expenses are attributed to the selected account in the monthly/yearly
  account breakdowns and charts. Hafilat top-ups use the selected account's
  Transport box.
- An expense paid by **debit** reduces the selected bank balance immediately;
  **credit** adds to the current card debt without reducing a bank balance.
- Credit-card spending and bill settlement use the secondary bank account.
- A box can hold **pockets** (sub-boxes): incoming money is split into them by
  their monthly amounts, a spend or move names the pocket, and the pockets
  always add up to the box. A pocket can start fresh each month (its leftover
  goes to another pocket of the same box) or build up to its own limit, with
  the extra leaving at month end like the box's own extra. Guilt-free starts
  fresh each month: its leftover goes to Roaming. Pocket names and amounts
  live only in the database (`backend/migrations/2026-11-14-sub-boxes.sql`).
- Paying the card bill is not counted as spending again (the purchases were
  already counted), on the dashboard and in the Excel report alike. Totals
  show debit, credit and cash separately plus spending across all accounts.
- When you pay off the credit card bill, hit "Pay off now" next to the
  credit widget — it logs a debit expense for the full amount, reduces your
  bank balance, and resets the credit total to 0.
- Switch between Monthly (pie chart + budget alerts) and Yearly (bar chart)
  views at the top of the dashboard card.
- Add reminders at the top; check them off once done to remove them.

No personal financial figures (salary, rent, budget limits, etc.) are
hardcoded anywhere in this repo — they only ever live in your Supabase
database, entered through the app itself.

The bank-account migration contains no personal amounts: the primary account
is seeded from the existing Supabase `settings.bank_balance`, the secondary
account starts at 0, and its box percentages/settings are copied from the
existing boxes. Display names, salary, balances, rent, percentages, and transfer
amounts stay in Supabase at runtime and are not written into source code.
