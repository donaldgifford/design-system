---
"@donaldgifford/design-system": minor
---

`blocks/list-card`: `ListCard`, a list from an API in a card with the states
it goes through: a skeleton while the first page loads, a line when there is
nothing, the rows with "Load more" under them, and the problem with a retry
when a request fails. It takes a `list` in the shape of a TanStack infinite
query with its pages flattened into `items`, and does not import that library.
The rows stay in the API's order and the headers do not sort.
