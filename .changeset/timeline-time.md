---
"@donaldgifford/design-system": minor
---

`TimelineItem.when` and `ChangelogItem.date` take a `ReactNode`, so a row's
time can be a `Time` and follow the Local/UTC choice like the rest of the
page: `when: <Time iso={event.at} />`. Text still works.
