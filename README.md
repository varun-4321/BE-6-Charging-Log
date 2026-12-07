# BE 6 ChargeLog

Offline-first Progressive Web App for tracking Mahindra BE 6 (59 kWh) DC/AC charging sessions, SOC changes, trip expenses in INR, and equivalent full-pack charge estimates.

## Deploying & Updating on GitHub Pages

1. Create a GitHub repository (for example, `be6-chargelog`) and upload all files from this folder (`index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, `sw.js`, `icons/`, and `README.md`) to the `main` branch root.
2. Go to **Settings -> Pages**, set **Source** to `Deploy from a branch`, select `main` and `/ (root)`, and click **Save**.
3. Open the published `https://<username>.github.io/<repo>/` URL in Safari on iPhone, tap **Share -> Add to Home Screen** to install as an offline PWA.
4. To update later: replace the updated files in the repository, increment `CACHE_NAME` in `sw.js` (for example `be6-chargelog-v2`), and push to `main`. Your saved `localStorage` charging records remain untouched.
