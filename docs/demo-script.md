# Demo script: Explore in Microsoft 365 Copilot

For someone showing or trying Explore, about 15 minutes. You need it installed first ([sideloading.md](sideloading.md)). Everything here is public data, and the disposal-well operator is fictional.

**The story:** a geoscientist asks a question in Copilot, gets an answer from the company's own files, checks the source, sees the evidence on a map, and leaves with a report. No other app.

**Start each part in a new chat. Say what you're about to show before you ask:** an answer takes 10 to 60 seconds.

**Each install holds its own files.** Ask the Otway questions in the Otway install, and the Capel and Faust ones in that install. Asked about the other, Explore says it has nothing, which is worth showing too.

## Part 1: an install with files in it (Otway Basin)

| # | Ask | Show | Seen in Copilot? |
|---|---|---|---|
| 1 | **Choose "Get started"** | It says what it holds, and only suggests questions it can answer | Yes |
| 2 | "Where is the Casino 4 well, and how do we know?" | The coordinates, the datum, and the file and page they came from. Open the source and check | Not yet; right through the live tools |
| 3 | "Show the wells from our subsurface files on a map." | All 28 wells. Until a data steward approved their datum, 27 were kept off the map | Yes |
| 4 | "Make the wells dark blue, on a satellite background." Then: "Save this as my style." | The map and its legend change. The style can be used again | Recoloring, yes. Saving, not yet |
| 5 | "Show survey line GA-302-10 on a map." | **It says it doesn't have it.** It doesn't make up a map | Yes |
| 6 | "Write me a report on what we found about Casino 4." | A Confirm, then Word, PDF and HTML files in your OneDrive, each statement with its source | Not with this question |

## Part 2: from an empty install (Capel and Faust basins)

> **Not rehearsed yet.** The starter set has never been added in Azure. Run through this once before showing anyone.

| # | Do | Show |
|---|---|---|
| 1 | Choose "Get started" | It says it has no documents, and offers two public sets, each with its source, licence, size and cost |
| 2 | Say yes, as the data steward | Nothing is downloaded before that yes. It takes about 10 minutes, so talk, or switch to an install that's already loaded |
| 3 | "Do the gravity and magnetic studies agree on how deep the basement is?" | Two reports compared, each cited. Explore sets out the disagreement and leaves the verdict to you |
| 4 | "Show survey lines GA-302-03 and GA-302-10 on a map with their seismic sections, and the basement and faults underground." | Seismic pictures hung where they were shot, with the faults around them. **Needs both public sets,** and the survey lines' datum approved by the data steward |

## If someone asks

- **"Can it use our files?"** Yes: PDF, LAS and GOCAD surfaces, private to you until you share them. Use public files in a demo.
- **"Does it learn our data by itself?"** Partly. When a file leaves out its datum, what its depths are measured from, or what a curve means, it asks whoever brought the file, then offers the answer to a data steward as a rule. Other naming rules are set up by whoever runs the install.
- **"Is it ever wrong?"** Yes. On 29 test questions it gave 67% of what we expected ([how we measured](strategy.md#what-a-good-answer-is)). That's why every answer shows its source.
- **"Can we all have it?"** Each person installs it for now. Publishing to a whole organization waits on a [Microsoft bug](https://github.com/OfficeDev/microsoft-365-agents-toolkit/issues/16643).

**Tell us what happened:** what you asked, what you got and what you expected, as an [issue](https://github.com/jammo-icloud/explore-on-foundry/issues). The repo is public, so leave out company data and names.
