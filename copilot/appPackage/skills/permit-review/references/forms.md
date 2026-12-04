# RRC forms in Explore

Explore names each imported document's form from the document itself, not from its file name.

| Form | What it is | Facts Explore reads | Checked against the RRC? |
|---|---|---|---|
| W-14 | Permit to dispose of oil and gas waste by injection: the disposal permit. Usually one per well, sometimes amended | `permit_number`, `permit_date`, `max_pressure_psi`, `max_bbl_per_day`, `injection_top_ft`, `injection_bottom_ft` | Yes, all six |
| H-5 | Disposal or injection well pressure test: the mechanical integrity test | `test_date` | No: always unverified |
| well-record | Completion report or log (W-2, G-1, W-15, log headers) | Formation tops from the logs | No. The tops say which formation the permitted interval starts in |
| seismicity | A seismic response area plan (for example Northern Culberson-Reeves) | None: search only | No |
| unknown | Couldn't be identified | Whatever matches the W-14 patterns | Yes, if a well was identified |

## Fact names, in plain words

- `max_pressure_psi`: maximum surface injection pressure, psi.
- `max_bbl_per_day`: maximum daily injection volume, barrels a day.
- `injection_top_ft`, `injection_bottom_ft`: the permitted injection interval, feet.
- `permit_number`, `permit_date`: the W-14 permit's number and issue date.
- `test_date`: the date of the H-5 test.

## Tolerances

- Pressure and volume: verified only on an exact match.
- Interval: verified within 10 ft of the RRC's value.
- Permit number and date: verified on an exact match.
