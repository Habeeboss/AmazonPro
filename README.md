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

## Before deployment

Add operational alerts and a scheduled reconciliation process for missed Stripe events and orphaned checkout attempts. Define inventory, fulfillment, refunds, and order support. Complete the test matrix in a dedicated Stripe sandbox first, then use a staging deployment to validate HTTPS, webhooks, production logging, and credential handling. Add secure cookies, login throttling, and request forgery protection for the remaining forms. Rotate credentials that were previously stored in source.
