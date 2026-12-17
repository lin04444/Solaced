# Charts and popularity

Every ranking in Solaced comes from an external source with authorised access,
stored as a dated snapshot on the Solaced service. Nothing is invented, shuffled
or filled in with mock data. When a source has not been synced yet, the app says
so instead of showing a substitute list.

## Providers

| Provider | State | Data | Needs |
| --- | --- | --- | --- |
| Open Library trending | **Operational** | `/trending/{now,daily,weekly,monthly,yearly}.json`: ranked works from Open Library's reading-log and borrowing activity | Nothing (a contact address in `OPENLIBRARY_CONTACT` is courteous) |
| Open Library rising | **Operational** | Search sorted by trending with `trending_z_score`, i.e. books whose activity grew fastest | Nothing |
| Open Library genres | **Operational** | Search `sort=trending` per subject (31 genres) | Nothing |
| New York Times Best Sellers | Off by default | Overview of the current lists, rank, weeks on list, previous rank | `NYT_API_KEY` **and** `NYT_LICENSE_CONFIRMED=true`. NYT's terms allow non-commercial use only, require attribution and limit storage to 24 hours (enforced: older NYT snapshots are deleted). New developer registrations were closed when this was written. |
| Webnovel platforms | Not available | — | No authorised public ranking API is known; nothing is scraped |
| Light novel catalogues | Not available | — | An authorised feed from a publisher or licensor |
| Commercial distributors | Not available | — | A distributor contract; sales data is confidential |
| Publisher catalogues, regional bestseller lists | Not available | — | Licences from the list owners |
| Solaced internal chart | Waiting for data | Purchases and reads on the service, real environment only | At least 10 books and 200 events; simulated purchases never count |

## Sync

- Runs on the service, never in the app, and never when someone opens Home or
  Charts.
- A scheduler checks every ten minutes what is due: Open Library "now" every 3
  hours, "daily" and rising every 6 hours, weekly/monthly/yearly and genres every
  24 hours, NYT every 24 hours when enabled. Requests to one provider are spaced
  at least 1.2 seconds apart and identify Solaced in the User-Agent.
- Each successful fetch is stored as a snapshot (`ranking_snapshots`,
  `ranking_entries`). A failed fetch is recorded in `sync_runs`; the last good
  snapshot stays visible and is marked stale.
- `POPULARITY_SYNC=off` disables the scheduler. Administration → Popularity
  shows every job, its last run and error, and can start a sync manually.

## Movement

Rank changes (up, down, new, best rank, days on chart) are computed only by
comparing two real snapshots of the same list. The first snapshot shows no
movement ("No movement yet"). NYT's own previous rank and weeks on list are
shown as NYT's figures.

## Personalisation

Global charts are always shown in the provider's order. Filters (genre, fiction
or non-fiction, language) hide rows but keep the original rank numbers.

The separate "Trending for you" section on Home re-ranks trending books with:
popularity 35 %, genre match 25 %, growth 15 %, format 10 %, reading history
10 %, novelty 5 %. It is labelled as personalised and never presented as a chart.

## Labels

Every chart row and Home section names its source and when it was updated. A
book from a chart is not called "available" unless a Solaced product exists for
it; otherwise it links to the bookstore search.
