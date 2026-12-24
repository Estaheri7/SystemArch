# Analysis

Analysis reads the authored model. It never changes it, contacts a system or measures anything.

## Findings

Each finding names its rule and version, a category (integrity, consistency, architecture, security, behavior or custom), the items it concerns, the evidence, and one of three certainties:

| Certainty | Meaning |
| --- | --- |
| Contradiction | The model disagrees with itself |
| Possible problem | Declared facts allow a problem |
| Not declared | A fact the rule needs is missing |

A review belongs to one model hash. After an edit, run it again. Moving items on a canvas does not change the hash.

The security rules compare declarations only. They read data classifications, `encryption-at-rest`, authentication values and contracts, and `zone:<name>` tags. A tag on a composite also applies to its interior. They do not test a system and do not show compliance.

## Your own rules

A rule selects components by category, capability, tag or definition ID, and reports those that meet a condition. Conditions check a property, compare a value (time and size units convert), count relationships, or look for a path. They combine with all, any and not.

Limits: 50 conditions, 6 levels, paths up to 20 steps, 200 rules. Rules are data. They cannot run code, use regular expressions or contact other systems. If a path search reaches its limit, or a compared value is missing, the result is "not declared".

## Change impact

The preview follows typed links from an item and lists every path. A caller can notice a change in what it calls; a broker and its consumers can notice a change in a publisher. Shared documents are listed but do not connect otherwise unrelated parts. The list can be limited to one scope and everything inside it.

Each kind of change offers the values that the item really has: property values, contract bindings and operations, quantities and replicas, port direction and trust zone, deployment placement, or a name. The edit runs on a copy and the review findings are compared. A deletion also lists everything that would be removed or repaired. If an item has nothing of the chosen kind to change, only connected items are shown.

## Deleting items

A deletion lists what is removed with the item and which references on other items are repaired. Documents that belong to a removed item move to the nearest remaining owner unless you choose to delete them too. A deletion is refused if another component requires the item in a property. It is one edit, so one undo restores everything.

## Replacing an interior

A component with a reusable interior can change to another version or to a different interior. Matched items keep their ID, so everything that refers to them stays linked. Suggested matches use the name and definition, and you can change them. Unmatched items are deleted as described above. Edits made inside the old interior are lost, and the preview says so.
