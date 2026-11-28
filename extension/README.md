# ValuSee Browser Extension

1. Start ValuSee locally or deploy it at `https://valusee.com`.
2. Open `chrome://extensions` or `edge://extensions`.
3. Enable Developer mode and choose **Load unpacked**.
4. Select this `extension/` directory.
5. Open the extension settings, enter the ValuSee address and sign in. Administrators with MFA enabled must also enter the current authenticator code. Local development may use `http://127.0.0.1:8000` without a token.
6. Open a supported product detail page, review the visible SKU, price, discounts, region and membership conditions, then send it to ValuSee.

The extension only reads the product page the user is currently viewing. It does not crawl search results or bypass login/captcha controls. Captured fields enter a `pending_confirmation` inbox; a price snapshot is persisted only after final confirmation in ValuSee.

After updating the unpacked extension, click **Reload** on the browser extension management page. Version 0.4.6 includes the orange ValuSee icon and uses the V8 collector protocol and checks the content-script version so an already-open tab cannot silently reuse an older collector. It validates saved sessions against the API, supports the required image CAPTCHA during account login, reports missing title, price, or SKU fields separately, and displays the active collector version beside the source. JD title extraction ignores unscoped title values from page scripts, waits briefly for its dynamically rendered product title, and falls back to a long selected product option when title nodes are unavailable. The collector prioritizes the selected JD SKU and labeled JD price state, prefers visible after-coupon/effective prices on Taobao and Tmall, records the original price without double-counting discounts, and normalizes selected variants and store names. Pinduoduo wholesale pages retain the full visible title, minimum and maximum wholesale prices, minimum order quantity and available package variants; the editable price is explicitly labeled as the range minimum until the user confirms a package and quantity.
