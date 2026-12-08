# Etsy Shared Inventory

A minimal serverless web app to manage stock for made-to-order Etsy clothing from one physical inventory because Etsy is too lazy to implement something as trivial as this. It is the bare minimum to have a shared inventory, complete with webhooks that automatically register sales and update your stock so you don't lose another night's sleep because someone didn't update their stock and now it turned into a family crisis.


<img width="2574" height="1874" alt="image" src="https://github.com/user-attachments/assets/e03a305d-a117-49c9-88eb-e2022b317fff" />

## Setup

- Cheapest way to host it would be vercel, so fork this repo, go to vercel and import it.
- Import the .env.example to the project, and for now, just leave it be, also add a free postgres db to it directly from Vercel, name the variable DATABASE_URL
- Deploy and wait until Vercel assigns a domain to your app, it's gonna replace example.com from here on.
- On Etsy Developer, register a new application, add the Etsy OAuth callback `https://example.com/api/oauth/callback` to it. Copy the approved application's keystring and shared secret with the shop ID because you need to add it back to the env vars of Vercel.
- Add this webhook `https://example.com/api/webhooks/etsy` to your Etsy application and have it fire on `order.paid` and `order.canceled`. Etsy will supply another signing secret, set `ETSY_WEBHOOK_SECRET` in Vercel.
- Keep `ETSY_LIVE_WRITES=false` while verifying the shop and previewing mapping.
- Redeploy with all the env vars set and you are good to go! login with admin:YOUR_PASSWORD

## Using it

This part is unintuitive so launch them PRs, but when in the web app, go to the settings and connect your shop to the app you just created on Etsy developer. Then go to the Listings, select those items that share the same variants and are from the same physical stock, the system should automatically group the variations together and give you one "group of stock" in the stock section, from there, you get to decide how many items per variation you have in stock.

## Disclaimer

This piece of software is experimental and the bare minimum to keep everything functional, do not expect any assistance or help from me.
