# AmazonPro local storefront

Use Node.js 24.x and a loopback MongoDB Community server. Checkout is available with Stripe sandbox credentials.

## Start locally

1. Start an existing localhost MongoDB instance or run `docker compose up -d mongodb` with Docker running. Windows users can also run the MongoDB Community ZIP distribution directly. [MongoDB Windows ZIP setup](https://www.mongodb.com/docs/v8.0/tutorial/install-mongodb-on-windows-zip/)
2. Run `npm ci`, then `npm run seed`. The seed creates 3 categories and 12 sample products. Running it again does not duplicate the sample records.
3. Run `npm start` and open [the local storefront](http://127.0.0.1:3000). Create a customer account from the home page or browse by category.

The default database is `mongodb://127.0.0.1:27017/amazonpro_local`. Override it with `MONGODB_URI`. `PORT` defaults to 3000. The app creates a random session secret on each startup unless `SESSION_SECRET` is supplied via the environment. Set a stable local secret if your session should survive restarts. Keep credentials out of source files.

New accounts are customers. To test the category admin screen, use a trusted local database operator to set the `role` field of a dedicated test user to `admin`. Signup cannot assign this role. Use the navigation menu to sign out.

If this workspace has MongoDB unpacked under `.local` and it has stopped, start it again from the project directory in a separate PowerShell window.

```powershell
$mongoBinary = Get-ChildItem .local -Filter mongod.exe -File -Recurse | Select-Object -First 1
& $mongoBinary.FullName --dbpath .local/mongo-data --bind_ip 127.0.0.1 --port 27017
```

## Import a demo catalog

Download the [DummyJSON products response](https://dummyjson.com/products?limit=60&select=id,title,price,category,thumbnail) into `.local/dummyjson-products.json`, then run `node scripts/import-dummyjson.js`. The importer validates the batch before writing and targets `amazonpro_catalog_staging` on localhost. Repeat imports update the same products by source ID. [DummyJSON product documentation](https://dummyjson.com/docs/products)

To browse the imported catalog, launch the app from a separate PowerShell session.

```powershell
$env:MONGODB_URI = 'mongodb://127.0.0.1:27017/amazonpro_catalog_staging'
$env:PORT = '3001'
npm start
```

Open [the demo catalog](http://127.0.0.1:3001/page/1).

## Configure Stripe sandbox checkout

1. Select the intended Stripe sandbox and save its secret test key in the ignored `.local/stripe.env` file as `STRIPE_SECRET_KEY=sk_test_…`. A restricted test key must be able to create, read, and expire Checkout Sessions. The app rejects live-mode keys. [Stripe API keys](https://docs.stripe.com/keys)
2. Authenticate Stripe CLI to the same sandbox. Run the following listener while testing. If the CLI was unpacked to this workspace, use `& '.local/stripe-cli/stripe.exe'` in place of `stripe`. [Stripe CLI webhook forwarding](https://docs.stripe.com/stripe-cli/use-cli)
3. Add the listener's signing secret to the same ignored file as `STRIPE_WEBHOOK_SECRET=whsec_…`. Stop any storefront already using that port and run `npm run start:sandbox`. Open the storefront at `127.0.0.1`, which is also the hostname used for checkout return URLs. If using a different port, set `PORT` and update the listener's destination.

```powershell
stripe listen --events checkout.session.completed,checkout.session.expired,payment_intent.payment_failed --forward-to http://127.0.0.1:3000/stripe/webhook
```

Add products to your cart and select **Pay with Stripe sandbox**. The app snapshots the current catalog prices in integer USD cents, opens a card-only hosted Checkout Session, and shows the order in **Orders**. Start only one checkout per shopper at a time. To change what you want to buy, cancel the active checkout and start another from the updated cart. [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment.md?ui=full-page)

## Verify

Run `npm test` with localhost MongoDB running. The tests create and drop isolated databases. The checkout suite uses the Stripe SDK against a local simulation and signed event fixtures. Set `MONGODB_TEST_PORT` if MongoDB uses another port.

For sandbox verification, use separate orders for these checks. [Stripe test cards](https://docs.stripe.com/testing)

| Scenario | Expected result |
| --- | --- |
| Success | Pay with `4242 4242 4242 4242`, a future expiry date, and a test CVC. Stripe completes the payment, the order is marked paid, and only purchased lines are cleared. |
| Decline | Pay with `4000 0000 0000 0002`. Stripe displays a decline, the signed failure event marks the order declined, and the cart remains available. Retry the same checkout with a success test card. |
| Cancellation | Use the back link on hosted Checkout, then choose **Cancel checkout** on the order. Stripe expires the session and the app marks the order cancelled. The cart stays available for a new order. |
| Repeated submission or event | Submit the same checkout form twice and verify one order and one Checkout Session. After payment, replay the completion event through a sandbox webhook destination and check that the paid order and cart remain correct. |

If a paid order is stuck awaiting confirmation, first check webhook delivery in Stripe and replay it while the app is running. You can also revisit `/orders/<order-id>?checkout=return` while signed in as the shopper to ask Stripe for the current state. If Stripe session creation returned an ambiguous error and its session ID is missing, retry the same order promptly. After the app's 23-hour retry window, verify the payment in Stripe by the order ID before clearing the active order. Never reset an order based solely on a browser redirect.

## Indexed catalog search

The default search works with standalone MongoDB. Enable the indexed backend on MongoDB Atlas or a deployment configured for MongoDB Search. On Windows, the MongoDB Atlas Local Docker image can provide a development-only Search deployment. [MongoDB local setup](https://www.mongodb.com/docs/search/self-managed/current/installation/quick-start/)

Set `MONGODB_URI` to the Search-capable storefront database, seed it if needed, and run `node scripts/create-search-index.js`. Once the index is ready, set `MONGODB_SEARCH_BACKEND=indexed` and start the storefront. Start a fresh search when switching backends because continuation cursors are backend-specific.

To compare performance, point `MONGODB_BENCHMARK_URI` at a development Search deployment with permission to create and drop isolated benchmark databases. Specify `authSource` explicitly for authenticated deployments that need it. Run the same command with the backend unset and then set to `indexed`.

```powershell
Remove-Item Env:MONGODB_SEARCH_BACKEND -ErrorAction SilentlyContinue
node scripts/benchmark-search.js 1000 10000
$env:MONGODB_SEARCH_BACKEND = 'indexed'
node scripts/benchmark-search.js 1000 10000
```

The indexed run waits for the search index to become queryable before timing requests and checks that broad and typo searches can enumerate all expected matches across pages.

### Benchmark a launch catalog in staging

Deploy the scan and indexed configurations against the same launch catalog. Use equivalent app and database resources, and make sure the index is ready. Aim both endpoints at a test environment where load testing is allowed.

Set `STAGING_SCAN_SEARCH_URL` and `STAGING_INDEXED_SEARCH_URL` to the two `/api/search` endpoints. If they require authorization headers, pass those values privately in `STAGING_SCAN_AUTHORIZATION` and `STAGING_INDEXED_AUTHORIZATION`.

Save a JSON workload with `queries` (sanitized terms, including repeats to represent frequency), `requests` (requests per run), and `requestsPerSecond` (the expected peak search rate). Include broad searches, typos, and no-match queries, and use a large enough sample for tail percentiles. Run `node scripts/benchmark-staging-search.js <workload.json>`. The runner reverses backend order for the second round and reports latency percentiles, failures, empty pages, and continuation coverage for each run. Timing includes HTTP and JSON parsing. Compare successful response counts alongside latency; a backend that drops requests should not gain an advantage from the latency statistic.

## React storefront and Firebase

Install frontend dependencies with `npm ci --prefix frontend`. Run the Express backend on port 3000, then run `npm run dev --prefix frontend` and open the origin Vite prints. Run `npm run build --prefix frontend` for the production build. Set `AMAZONPRO_REACT=1` before starting Express to serve the built SPA. The default startup continues to serve the EJS storefront during the migration.

The React routes use JSON endpoints alongside the legacy EJS routes. Local signup and login still use Passport. When using Vite with Stripe sandbox checkout, set `REACT_STOREFRONT_ORIGIN=http://127.0.0.1:5173` in the Express process so Stripe returns the shopper to the Vite site. The built storefront on Express uses its own origin for loopback testing.

Firebase sign-in is optional. Enable Email/Password in your Firebase project. Put the public web config in `frontend/.env.local` as `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_AUTH_DOMAIN`, and `VITE_FIREBASE_APP_ID`. Set `FIREBASE_PROJECT_ID` to the same project in the Express process. The frontend sends Firebase's ID JWT in an Authorization header. Express verifies it with Firebase Admin, requires verified email, and creates an AmazonPro session. Firebase identities are keyed by UID, and an existing Passport account with the same email requires its existing login. Keep service-account credentials outside the frontend and repository.

### Local Firebase authentication test

The demo uses Firebase's Authentication Emulator and the existing local staging catalog. It does not send real email. Run each service in a separate PowerShell window from the project directory.

```powershell
npx --yes firebase-tools emulators:start --only auth --project demo-amazonpro
```

```powershell
$env:NODE_ENV = 'development'
$env:MONGODB_URI = 'mongodb://127.0.0.1:27017/amazonpro_catalog_staging'
$env:PORT = '3004'
$env:FIREBASE_PROJECT_ID = 'demo-amazonpro'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
npm start
```

```powershell
$env:AMAZONPRO_API_ORIGIN = 'http://127.0.0.1:3004'
$env:VITE_FIREBASE_PROJECT_ID = 'demo-amazonpro'
$env:VITE_FIREBASE_API_KEY = 'demo-key'
$env:VITE_FIREBASE_AUTH_DOMAIN = 'demo-amazonpro.firebaseapp.com'
$env:VITE_FIREBASE_AUTH_EMULATOR_URL = 'http://127.0.0.1:9099'
npm run dev --prefix frontend -- --port 5174 --strictPort
```

With `EMAIL_OTP_ENABLED` unset, run `node scripts/smoke-firebase.js` from a fourth terminal to exercise the legacy Firebase ID-token exchange and Passport APIs against the emulator. This script verifies the legacy email-link sequence through the emulator APIs. For a hosted numeric-code test, enable the SMTP and Firebase Admin settings below.

### Hosted Firebase on HTTPS staging

For numeric email codes, set `EMAIL_OTP_ENABLED=1`, `EMAIL_OTP_SECRET` (a dedicated random secret of at least 32 bytes), and `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` in the server environment. Nodemailer requires TLS. Use port 465 for implicit TLS or a provider-supported STARTTLS port such as 587. Render Free blocks SMTP ports 25, 465, and 587. Use a paid instance or an SMTP relay with a supported alternate port such as 2525. [Render outbound port rules](https://render.com/docs/outbound-connections)

For Firebase OTP, configure Firebase Admin credentials with permission to manage Firebase Auth users and sign custom tokens. On Render, mount the service-account credential as a Secret File and set `GOOGLE_APPLICATION_CREDENTIALS` to its path. Keep the existing Firebase project ID and Vite web settings. Customers can enter an email code for Firebase signup or login in React. AmazonPro password signup also requires a code when enabled, and **Forgot password?** uses a separate code. Resetting a Passport password invalidates that user's existing sessions.

1. Register the staging web app in your Firebase project, enable Email/Password, and add the exact staging hostname to Authentication's authorized domains. Build with the web app's public `VITE_FIREBASE_*` configuration and set `FIREBASE_PROJECT_ID` to the same project on Express. Leave the Firebase emulator variables unset. [Firebase password authentication](https://firebase.google.com/docs/auth/web/password-auth) · [Email action redirects](https://firebase.google.com/docs/auth/web/passing-state-in-email-actions)
2. Serve the built React app and `/api` on the same HTTPS origin. Set `AMAZONPRO_REACT=1`, a stable `SESSION_SECRET`, and `SESSION_COOKIE_SECURE=1`. If a trusted reverse proxy connects over loopback and terminates HTTPS, have it overwrite `X-Forwarded-Proto` and set `TRUST_LOOPBACK_PROXY=1` in Express.
3. Test with a new mailbox you control. Use **Sign up with Firebase**, confirm unverified login is blocked, open the delivered verification link, and sign in with Firebase. Reload `/profile` to confirm the session holds, then sign out and confirm the page is protected again. With a separate test account, run the same signup/login/logout checks using the regular Passport buttons.

## Before deployment

Add operational alerts and a scheduled reconciliation process for missed Stripe events and orphaned checkout attempts. Define inventory, fulfillment, refunds, and order support. Complete the test matrix in a dedicated Stripe sandbox first, then use a staging deployment to validate HTTPS, webhooks, production logging, and credential handling. Add secure cookies, login throttling, and request forgery protection for the remaining forms. Rotate credentials that were previously stored in source.
