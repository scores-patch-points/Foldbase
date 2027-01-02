# A row belongs to whoever wrote it

Built 2027-01-02, at the owner's asking: data one person makes is not controlled by another. `app/whose.mjs` decides, `app/whose-ui.js` shows it.

In a table shared with other people:

| | the row's writer | the Foldbase's owner | anybody else |
|---|---|---|---|
| change a cell | yes | suggests | suggests |
| use or dismiss a suggestion | yes | no | no |
| delete it for everybody | yes | no | no |
| hide it from everybody but its writer | | yes | no |
| bring a deleted row back | yes | no | no |

- Each device works this out for itself from who signed what. Nobody is asked, and a changed program on one side changes nothing on the other.
- A suggestion stays beside the cell until the writer answers it or whoever made it takes it back. One person has one suggestion for a cell: the latest.
- A program (a sync, an automation) follows the same rule: what it writes to somebody else's row is a suggestion. The same value again writes nothing. A note it keeps in no column, such as a record's Airtable id, is not the row's and still counts.
- A form's answers, collected into a table, are rows of whoever collected them. To leave the answers with whoever gave them, use the App builder (`APP-BUILDER.md`).
- One person's own devices are one writer. The log never says which devices are one person's, so others first see an edit from the phone to a row from the laptop as a suggestion; the laptop then says it over in its own name.

## Typed gaps

- **The table itself.** Whoever may edit can rename a field, and the Foldbase's owner can delete a field, a table or a database. The rows in it go from view with it, for their writers too. They stay in the log.
- **Documents, notes, spreadsheets, contacts, events and files** are shared as before: anybody invited to edit can change their text, and the owner can delete a file somebody attached to their own row.
- **Hiding is not secret**, and neither is deleting: whoever could read a row may have copied it.
- **Saying over** comes within moments of the edit, so somebody watching the log closely could guess that two devices are one person's.
- **A row id used by two people** is two rows, each with its own writer's words. A link to that id opens one of them, and a hostile member could choose which.
- **A branch** merged by somebody else brings in its writer's own words, chosen by another.

## Checks

`node --test app/test/whose.test.mjs` (real devices over a relay, one of them hostile, and 400 random logs) and `node app/e2e/whose-rows.mjs` (two browsers).
