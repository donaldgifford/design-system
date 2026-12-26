---
"@donaldgifford/design-system": minor
---

`blocks/model-output`: `ModelOutput`, a frame around text a model wrote. It
always carries the label "model output", the model and the prompt version. It
takes strings and not children, so no markup can be passed in; it cuts each
statement at `maxLength` (2000 by default), wraps unbroken text and drops
bidirectional control characters (`stripBidi`, also exported).
