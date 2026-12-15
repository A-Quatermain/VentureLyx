---
title: Operate
section: modules
module: operate
order: 20
summary: Pipeline, leads, customers, jobs, invoices, your service catalog, and connecting your own website's lead form.
---

# Operate

Operate is where day-to-day business runs: leads coming in, deals moving
through stages, customers, scheduled jobs, and invoices.

## What it does

- **Pipeline** — every deal, from new lead to won, as a drag-to-move
  board. Each card shows its value and how long it's sat in that stage.
- **Leads** — campaign replies and leads you add by hand, newest first,
  with an AI-drafted follow-up you can send or edit.
- **Customers** — your contact records, once a lead becomes a customer.
- **Jobs** — every scheduled, in-progress, and completed job.
- **Invoices** — create, send, and track invoices. Mark one paid or
  partially paid as money comes in. There's no online payment collection
  or tax calculation built in — you record payments yourself.
- **Catalog** — your list of services and prices, used when you build an
  invoice or a job.
- **Website intake** — a key you generate so your own website's lead
  form can send submissions straight into Operate as new leads.

## How to...

### Move a deal through the pipeline

Open Operate → Pipeline. Drag a card to a different stage, or open it and
change the stage directly. The column header shows the total value of
everything sitting in that stage.

### Work a new lead

Open Operate → Leads. New leads (from a campaign reply or added by hand)
sort newest first. Open one to see the AI-drafted follow-up — edit it if
you want, then send it.

### Create and send an invoice

Open Operate → Invoices → New. Pick a customer, add line items (from
your catalog or typed in), and send it. When payment comes in outside
Venturelyx, open the invoice and mark it paid or partially paid.

### Set up your service catalog

Open Operate → Catalog and add each service with its price. These show
up as quick-pick line items when you build an invoice or schedule a job.

### Connect your own website's lead form

Go to Settings → Operate Intake Keys and create a key. Give it to
whoever manages your website (or your site's backend) and have it POST
each new form submission to:

```
POST https://api.venturelyx.com/v1/operate/intake
Authorization: Bearer <your intake key>
Content-Type: application/json

{
  "name": "Jane Smith",
  "email": "jane@example.com",
  "phone": "555-123-4567",
  "reference": "your-own-form-submission-id",
  "details": { "message": "Interested in a quote for..." }
}
```

`reference` should be a submission ID your own site generates — sending
the same one twice is treated as the same lead, not a duplicate. `name`,
`email`, and `reference` are required; `phone`, `details`, and
`honeypot` are optional. This does not use your login session — it's a
separate key made for your website's backend to call directly, with no
browser involved. You can revoke a key any time from the same settings
page.

If your own form has a hidden field meant to catch bots (invisible to a
real visitor, hard for a bot to resist filling in), pass its value as
`honeypot`. A non-empty value doesn't drop the lead — it just skips the
auto-reply described in
[Respond to leads faster](/help/modules/respond-to-leads-faster).

## Common problems

**A website submission didn't show up as a lead.** Check the key hasn't
been revoked, and that the request includes `name`, `email`, and
`reference` — all three are required. The same `reference` sent twice
won't create a second lead on purpose.

**An invoice total looks off.** There's no tax calculation built in —
line item totals are exactly what you entered. Check your catalog
prices and line items.

**I don't see Pipeline, Leads, Jobs, or Invoices.** Operate isn't turned
on for your business yet. See [Billing & plans](/help/modules/billing)
to add it.
