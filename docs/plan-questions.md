# Plan: ingestion that asks

**Status: built 2027-01-01 and tested on real files, not yet used in Copilot.** The first piece of the [ontology that builds itself](strategy.md#what-comes-next-in-order).

**The idea (from the product owner):** when a file leaves something out, ask the person who brought it, and use the answer. Before this, Explore reported the gap and moved on.

**The example:** a fault surface is imported into the Otway install. The file gives depths, but not what they're measured from, so the map left it out. One question fixes that.

## What happens

1. **Notice.** Right after an import, Explore lists what it couldn't work out (`src/core/questions.ts`).
2. **Look first.** It searches the file and its neighbours for the answer, so it can ask "Page 3 of the report says sea level. Is that right for this file?" and not "What is the datum?"
3. **Ask in the chat.** At most three questions, the ones that unlock most first, each saying what an answer changes: "Then 50 faults can be drawn."
4. **Use the answer at once.** The file doesn't have to be read again.
5. **Keep it honest.** The answer is stored as a claim with who said it and when. Every answer that depends on it says "as stated by …", not "from the file".
6. **Offer to make it a rule.** "Do this for every file in this collection?" goes to the data steward.

## Who may answer

| | Applies to | Who |
|---|---|---|
| **An answer about my own file** | That private file only | The person who imported it |
| **When the file is shared** | The answer goes along, marked as waiting for review | The steward accepts or rejects it |
| **A rule** | A whole collection, now and later | The steward only, as today |

## Rules

- **"I don't know" is a good answer.** The item stays off the map, and the question stays open.
- **Check the answer against the data.** A wrong datum puts a well in the wrong place, and a wrong depth origin puts the seafloor above the sea. If an answer doesn't fit, say so before using it.
- **A model never answers its own question.** It can suggest an answer with evidence. A person decides.
- **Nobody is stopped.** Text and figures can be searched whether or not the questions are answered.

## What is built

Three kinds of question: **what depths are measured from**, **which coordinate system**, and **what an unknown curve is**. They cover the gaps seen most in the two public data sets. Later: what kind of document this is, and which well or line it's about.

**Checked:** Geoscience Australia's fault file, imported into the Otway setup, is asked about once and is then drawn from 1,570 to 12,871 m. "I don't know" leaves it off. The answer is marked as the person's, not the file's. Nobody else's files change. These wrong answers are caught:

- a depth that puts a fault above the seafloor;
- a datum that puts a well more than 100 m from where another file has it;
- a survey line whose length or heading no longer fits;
- a curve in the wrong unit.

The person can keep such an answer anyway, after being told why it doesn't fit.

## What it can't do yet

- **The checks need something to compare with.** With no other file about the same place, a wrong datum isn't caught. Explore says where the answer puts things, so an expert can see.
- **Only some answers can be used:** depths from sea level, and GDA94, GDA2020, WGS84 or NAD83, alone or with a UTM zone. Anything else is left open.
- **Clues come only from the same file, or one about the same well, line or area.** In tests, a wider search offered a Tasman Sea file as evidence for a well in Victoria.
- **Logs can have dozens of unknown curves.** It asks three at a time, those with most readings first.
- **It doesn't ask what a thing is.** In the Otway setup the fault file is called a surface, because only the Capel and Faust profile knows its name.
