---
name: permit-review
description: Review a saltwater disposal well's permit and records (RRC W-14 disposal permit, H-5 mechanical integrity test, well records) through the Explore tools. Use when the user asks what a permit allows (maximum injection pressure, permitted daily volume, injection interval, permit number or date), whether a permit is verified against the regulator, when a well was last tested, or gives SharePoint or OneDrive links to permits to import.
metadata:
  owner: explore-on-foundry
  version: "1"
---

# Permit review

The permits live in Explore's document store, not in your knowledge. Every fact comes from the Explore advisor (`ask_advisor`), which reads the imported documents and checks each fact against the Railroad Commission of Texas (RRC) data. Your job is to ask it well and show its answer faithfully.

## 1. Make sure the documents are there

- If the user gives SharePoint or OneDrive links, call `import_documents` with those links. Say it runs in the background, about a minute a document, that the documents are private to them until they share them, and that they can ask again shortly.
- If the user asks about a well and you don't know whether its permit is imported, call `list_documents` first. If nothing for that well is there, say so and ask for the permit's link. Don't ask the advisor about a document that isn't imported.
- A file listed under `being_read` or `failed` isn't searchable yet. Say which, in one line.

## 2. Ask the advisor one clear question

Call `ask_advisor` with the user's question in their words, plus what the advisor needs to answer it fully:

- the well id (SWD-001 to SWD-300) or the file name;
- which facts matter (pressure, volume, interval, permit number or date, last test date);
- "with citations (file, page) and whether each fact is verified against the regulator".

Example: `What are SWD-034's permitted injection interval and maximum injection pressure? Cite file and page, and say whether each is verified against the regulator's data.`

One well per call is clearer. For several wells, ask in one call only if the user wants a comparison.

## 3. Show the answer

Lead with the answer, then one line per fact:

> **Maximum injection pressure:** <value> psi (<file>, p. <page>) · verified

Keep each fact's status exactly as the advisor gives it:

| Status | Means | Say |
|---|---|---|
| verified | The document matches the RRC's record (pressure and volume exactly, the interval within 10 ft) | Nothing more |
| mismatch | The document and the RRC disagree | Both values, and that the regulatory team should check which is current. Don't pick one |
| unverified | The RRC has no value to compare (always true of H-5 test dates) | That it's read from the document only |

- When the advisor says which formation the interval's top is in (from the well's own logs), include it in one line.
- A well can have more than one permit version. The advisor prefers the latest permit date. If it mentions an amendment, say which date the figures come from.
- If the passages don't answer the question, say so. Don't fill gaps from general knowledge of RRC rules.

## 4. Then

- If the user asks where the well is, or what injection did against its permitted volume, call `show_map` with `focus_well`.
- If the user wants to act on the permit (cut or raise injection, shut in), say that the operations team does it with the Foundry operator agent, where every action needs an approval.
- Don't give legal or compliance advice. Report what the permit and the regulator's record say.

What each form is and which facts it carries: [the forms reference](references/forms.md).
