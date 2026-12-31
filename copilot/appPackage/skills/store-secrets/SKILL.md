---
name: store-secrets
description: Explain which secrets an Explore install needs, what each is called, where it is stored and how an administrator stores, replaces or checks it (Azure Key Vault). Use when someone asks how to turn on Mapbox maps, where to put an API key, token, password or other secret, what a secret's name is, how to replace one, or offers to paste one into the chat.
metadata:
  owner: explore-on-foundry
  version: "1"
---

# Store a secret

Explore needs no secrets by default: its parts sign in to each other with Microsoft Entra. A secret is needed only for a service outside Azure, and there is one place for it: this install's own Azure Key Vault.

## Never take the secret itself

- Don't ask for a secret's value. Don't accept, repeat, check or store one, in a chat, a file, a setting or a command.
- If someone pastes one, don't repeat it. Tell them it is now in this conversation's history, so they should revoke it where they got it, make a new one, and store that with the steps below.
- You can't store it for them. An administrator does it, in their own terminal.

## Which secrets there are

| Secret name | What it's for | Where to get it | App setting that reads it |
|---|---|---|---|
| `mapbox-secret-token` | Mapbox maps. The server makes a 30-minute token from it for each map; the secret never reaches the page. | Mapbox account > Tokens > Create a token. Scopes: `tokens:write`, `styles:read`, `fonts:read`, and no others. It starts with `sk.` and Mapbox shows it once. | `MAPBOX_SECRET_TOKEN` |

Use the names exactly. If someone asks about a secret that isn't in this table, say Explore doesn't use it. Don't invent a name.

Mapbox maps aren't finished in Explore yet. Storing the token now does no harm, but the map won't change.

## Where it goes

- The vault is in the install's own resource group, named `kv-explore-` and the install's six-character id. It has no public network access when the install's storage is private.
- Only the app Copilot calls can read values from it, with its managed identity. It can't change them.
- The app setting holds a pointer to the secret, never the value.

## How to store or replace one

For someone with Contributor on the resource group, on a computer with the Explore repository and `az login` done:

1. **Once per install:** put `KEY_VAULT=true` in `demo.env` and run `./scripts/up.sh`. It makes the vault, and adds a private endpoint (about $8 a month) when storage is private.
2. Run `node scripts/secrets.mjs set mapbox-secret-token`. It asks for the value, shows nothing as it is typed, stores it, and tells the app to read it again.
3. Run `node scripts/secrets.mjs`. It should say `stored: yes` and `Resolved`. It never shows the value.

**To replace one:** make the new secret, run step 2 again, check with step 3, then revoke the old one where it came from. Do it at once if the old one may have been seen.

**Don't** put a secret in `demo.env`, in an app setting typed by hand, in the repository or in an `az` command. The portal's Secrets page can't open a vault with no public access, so use the script.

## If it doesn't work

- **"this install has no vault":** do step 1.
- **"Azure didn't store it":** the account needs Contributor on the resource group.
- **`stored: yes`, but the app's view isn't `Resolved`:** wait a few minutes and run step 3 again; a new role takes time to apply. If it stays, run `./scripts/up.sh` again, which repairs the role and the network.
