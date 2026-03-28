/* ══════════════════════════════════════════════════════════════
   INTEGRATION PATCH — How to wire account.js + account_routes.py
   into your existing Kore_data-ex project
   ══════════════════════════════════════════════════════════════

   STEP 1 ── Run the new SQL migration
   ────────────────────────────────────
   mysql -u root -p kore_data < account_schema.sql


   STEP 2 ── Add account_routes.py to main.py
   ────────────────────────────────────────────
   In main.py, after the existing imports add:

     from account_routes import account_router
     app.include_router(account_router)

   That's it. All 10 endpoints are now live.


   STEP 3 ── Load account.js in home.html
   ────────────────────────────────────────
   In home.html, after the existing <script> tags at the bottom,
   add ONE line:

     <script src="/static/Js/account.js"></script>


   STEP 4 ── Replace the openAccountModal() function in home.html
   ───────────────────────────────────────────────────────────────
   The existing inline script in home.html has:

     function openAccountModal() {
       loadSidebarUser();
       const modal = document.getElementById('modal-account');
       if (modal) modal.style.display = 'flex';
     }

   Replace it with:

     function openAccountModal() {
       AccountSettings.open();
     }

   This opens the new full-featured modal instead of the old one.
   The old #modal-account div in home.html can stay or be removed —
   it won't be shown anymore.


   STEP 5 ── (Optional) Update sidebar avatar click
   ────────────────────────────────────────────────
   In home.html the sidebar avatar has:
     onclick="openAccountModal()"

   It will automatically call AccountSettings.open() after Step 4.
   No change needed.


   STEP 6 ── Copy account.js to your static folder
   ────────────────────────────────────────────────
   cp account.js  backend/static/Js/account.js


   FILE PLACEMENT SUMMARY
   ──────────────────────
   account.js          → backend/static/Js/account.js
   account_routes.py   → backend/account_routes.py
   account_schema.sql  → run once against MySQL


   THAT'S ALL. No other files need changing.
   ══════════════════════════════════════════════════════════════ */


// ── Minimal diff for main.py (add 2 lines) ────────────────────────────

/*
  BEFORE (in main.py, near top imports):
    from simulation_engine import simulation_router

  AFTER:
    from simulation_engine import simulation_router
    from account_routes    import account_router        # ← ADD

  BEFORE (in main.py, near app.include_router):
    app.include_router(simulation_router)

  AFTER:
    app.include_router(simulation_router)
    app.include_router(account_router)                  # ← ADD
*/


// ── Minimal diff for home.html (replace 1 function) ───────────────────

/*
  Find this block in home.html (inside the inline <script> at the bottom):

    function openAccountModal() {
      loadSidebarUser();   // refresh data before opening
      const modal = document.getElementById('modal-account');
      if (modal) modal.style.display = 'flex';
    }

  Replace entire function with:

    function openAccountModal() {
      AccountSettings.open();
    }

  Then add account.js script tag just before </body>:

    <script src="/static/Js/account.js"></script>
*/
