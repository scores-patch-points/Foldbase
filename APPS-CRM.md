# Foldbase CRM

Built 2027-01-01 (`app/crm.js`). **Apps > Foldbase CRM**: one press makes it and opens it.

- Five ordinary tables that point at each other: Deals, People, Companies, To do, Talks. Each is a tab. A table added to its database is a tab too.
- **Today** shows what is due, and the money at each stage.
- Open a person, company or deal: what points at it is underneath, with a + to add more.
- Stages, fields and views are changed the way any table's are (a field's menu, **Choices**).
- **Bring in contacts** copies Foldbase's own address book in: each person once, each company once.

## What came to every table with it

- A linked record can be picked, or made on the spot (**New…**). It is kept as `row:<its id>`, so a renamed company is renamed everywhere. Words an import left in a link stay words.
- A choice field can hold its choices, in order. A board shows them before there is a record.
- A board adds up its first currency field.

## Whose data

What is in it is what its owner wrote down. To let people fill in and keep hold of their own details, send them a form from the App builder (`APP-BUILDER.md`). Its answers stay in the App builder and are not rows here. Typed gap.

## Not yet

- Money is shown in dollars, as in every table.
- Mail does not file itself under a person.
- Two devices that open it for the first time before they have met make one each; the first is the one the icon opens, the other is in Tables.

## Tests

`node --test app/test/crm.test.mjs`, and in a real browser: `node app/e2e/crm.mjs`.
