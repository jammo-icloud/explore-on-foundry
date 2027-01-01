# Map providers: what their terms allow

Read on 31 December 2026 while building the map engines. **This is our reading, not legal advice.** Terms change: read the current ones before relying on any of this.

## May a saved report hold their map?

| Provider | Finding | How it was read |
|---|---|---|
| **USGS National Map** | Yes. Public domain; credit requested. US only. [Terms](https://www.usgs.gov/faqs/what-are-terms-uselicensing-map-services-and-data-national-map) | At source |
| **Azure Maps** | Tiles may not be saved. Screenshots may go in documents: up to 5,000 copies, a fixed credit, no change but size. [Terms](https://www.microsoft.com/licensing/terms/productoffering/MicrosoftAzure/MCA), Print Rights | At source |
| **Mapbox** | Not without print rights (Product Terms 1.7 and 2.8.1). [Terms](https://www.mapbox.com/legal/service-terms) | At source, PDF of 20 October 2026 |
| **Cesium ion** | Its output may not be stored for offline use, or shown after the contract ends (2.2.2). A signed agreement can change this. [Terms](https://cesium.com/legal/terms-of-service/) | Through a summary: check the wording |
| **Google and Bing maps in Cesium ion** | Google's: not in documents. Bing's: may not be stored. [Google](https://cesium.com/legal/terms-for-google/), [Bing](https://cesium.com/legal/terms-for-bing/) | Through a summary: check the wording |

We use the free Cesium library with no Cesium ion service, so the ion rows matter only if that changes.

**Open, and only Microsoft can say:** whether an image our server makes counts as a screenshot, and whether drawing wells on it counts as changing it. Reports use USGS and a link instead, so nobody has asked.

## Mapbox, before turning it on

**To settle with Mapbox:**
1. Does this app need a commercial licence? Production use in "business intelligence or analytics" does (1.2.3).
2. May its map be shown inside an AI assistant? The terms bar using the service to train, operate or improve AI (1.5).

**What it requires:**
- **A token, always,** even over another provider's tiles. Each map shown is a billed load.
- **Its logo and credits stay visible.** Nothing may cover them.
- **Its usage reports aren't blocked** (2.9.3), so the page must be able to reach `events.mapbox.com`.
- **No server cache** of its maps (1.9).
- **Mapbox sees which area is being viewed.** A company should know that before using it with its own data.

**Tokens:** the page gets one that lasts at most an hour. It can't be revoked, or tied to our address, since Copilot sends no referrer. The long-lived secret stays on the server, in Key Vault, with only `tokens:write`, `styles:read` and `fonts:read`. The last two haven't been tested with a real token.

## Links into Copilot

We found no documented link that opens an agent with a question filled in. Microsoft documents a Teams link that opens an app's install page ([deep links](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/build-and-test/deep-link-application)). Undocumented addresses may work.
