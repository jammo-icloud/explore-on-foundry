---
name: explore-test
description: Help a person install and try the Explore agent in Microsoft 365 Copilot when someone else already runs the install (sideloading), then record what worked. Use when a tester has been given the Explore package, asks how to install, sideload or test it, or wants to report a problem. To build an install in your own Azure, use explore-setup instead.
---

# Explore: install and test it

For a tester. They don't need Azure, this repo or a command line. The steps and the table of failures are in `docs/sideloading.md`, and what to try is in the README, "Test it in Microsoft 365 Copilot". Read both first and follow them. Don't repeat them from memory.

## Steps

1. **Which reader are they?** If nobody in their tenant runs Explore, stop and use the skill `explore-setup`.
2. **Check what they need,** one thing at a time: an account in the same tenant as the install, a Copilot licence, custom app upload allowed, and `explore-sideload.zip` from whoever runs the install. For anything missing, say who can give it.
3. **They install it,** in Teams, with their own sign-in. If they have an older Explore, they remove it first. The menus may not match the guide word for word: say what each step is for, and check the result, which is **Get started** as the first button. Never ask for a password or a code. Don't accept a permission for them.
4. **Try it in this order,** and stop at the first failure: Get started, one of the questions it suggests, a map, a change to how the map looks, an import, a question about the imported file, a report. Use the README's examples and compare with its "A good result" column. If Get started suggests something Explore then can't answer, that's a bug: report it.
5. **Ask something from their own work** that they know the answer to. Did it find everything it should have? Is each source right? Did it say what it couldn't find? Their answers are worth more than the examples.
6. **Write up the result:** what they asked, what they got, what they expected, the time in UTC, and where they ran it.

## Rules

- Public or invented files only. This is a prototype.
- **The repo's issues are public.** Before anything is posted, take out tenant and app IDs, names, company data and file contents, show the tester the text, and wait for a yes.
- Say what isn't tested yet, from the README. Don't explain a known gap away.
