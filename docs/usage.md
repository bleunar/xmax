# Admin guide

Everything happens on one page: `https://<your-host>/controller`.

The page is a single column of five numbered steps, in dark mode: Participants, Gift themes, Event details, Draw and Send. Work down the list.

- A step's number turns **green** when it's done, **amber** when it needs attention (a theme count that doesn't match, warnings in the draw, a failed email), and is outlined when it's the next one to do. The count on the right of each step says where it stands, such as "3 of 4".
- The top right corner always shows the overall status: *Setting up*, *Drawn, not sent*, or *Sent x of n*.
- Messages and errors pop up at the top of the screen. Success messages fade on their own. Click an error to dismiss it.
- **Reset or delete** sits at the very bottom, away from the everyday buttons.

## 1. Participants

Add each person with:

- **Name**: shown in the controller and in the greeting of their own email ("Hi Ana!"). Their giver never sees it.
- **Nickname**: what their giver sees as the headline of the reveal. Their full name appears under it.
- **Photo** (optional but recommended): click the circle next to a name and pick a picture, or take one on a phone. The photo is shown to their giver when the partner is revealed. Without one, the reveal shows their initials instead. The picture is cropped to a square, shrunk and stripped of location data in your browser before it is uploaded. Photos can be changed or removed at any time, even after sending, and **Remove photo** next to the person takes it off.
- **Email**: where their link is sent. Each email can appear only once.

Only the person who drew someone ever sees that person's photo.

To fix a typo, click **Remove** next to the person and add them again.

## 2. Gift themes

Add exactly as many themes as there are participants. The counter shows "*x* of *n*": green when it matches, amber when it doesn't. Each giver gets one theme at random, and each theme is used once.

## 3. Event details

Fill in the **venue**, the **date**, an optional **time** and the **minimum gift price**, then press **Save event details**. They appear on the last slide of every reveal. **Send to everyone** stays disabled until venue, date and price are set. You can still change them after sending: reveals always show the latest values.

## 4. Draw

**Exclusions (optional).** At the top of this step, pick two people who should never draw each other, such as a couple or housemates, and click **Add pair**. This works in both directions. Remove a pair with the **x** on its tag.

Then pick the assignment type with the **Random / Single cycle** switch and click **Draw**:

| Type | What you get |
|---|---|
| **Random** | Nobody draws themselves. The result can split into several small loops, such as A→B→A and C→D→E→C. |
| **Single cycle** | One big loop through everyone: A→B→C→…→A. |

Exclusions apply to both. If no valid draw exists (for example, too many exclusions in a small group), you get an error saying so.

The draw is **staged**. Nothing is sent yet, and you can:

- **Change any row** with the *Gives to* and *Theme* dropdowns. Rule breaks show in a "Check the draw before sending" box above the table, such as someone giving to themselves, an excluded pair, someone receiving 0 or 2 gifts, or a theme used twice. You're allowed to keep them, but sending asks you to confirm first.
- **Preview** any participant's reveal. Previews never count as "opened".
- **Draw again** to replace the draw. Manual changes are lost.

Changing participants, themes or exclusions discards the staged draw, so you must draw again.

## 5. Test, then send

1. **Send test email to me** sends one sample to your Gmail address. It links to a demo reveal, so you can check how it looks and that it doesn't land in spam.
2. **Send to everyone** emails each person their own link, after you confirm.

Totals (sent, opened, failed) appear above the assignments, and the *Status* column shows a colored dot and a word:

| Status | Meaning |
|---|---|
| Not sent (grey) | Not sent yet |
| Sent (blue) | Email accepted by Gmail |
| Opened (green) | The participant watched their reveal to the end |
| Failed (red) | Gmail rejected it. The error under the word says why, such as a mistyped address |

If any emails failed, the button changes to **Retry *n* unsent**. It only sends to people who haven't been sent an email yet. Nobody gets a duplicate, even if you click twice or have two tabs open: a second send is refused while the first is running. The one exception is a dropped connection at the very moment an email is accepted, which can leave that person marked failed, so a retry emails them again.

"Opened" is set when the reveal reaches its last slide, not when the email or link is first loaded. Mail scanners and link previews therefore don't trigger it.

## 6. After sending

Once any email is sent, setup is **locked**. You can't edit participants, themes, exclusions or assignments, so nobody's assignment changes behind their back.

To change something after sending, such as someone dropping out:

1. Click **Reset draw**, in *Reset or delete* at the bottom of the page. This deletes all assignments, and **every link already sent stops working**.
2. Make your changes, then draw and send again. Everyone gets a new link.

## Custom finale images

The last slide of the reveal shows a scheming face next to the summary card. By default it's the 😏 emoji. To use your own pictures:

1. Put image files in `public/img/schemers/`. Any name works. Allowed formats are PNG, GIF (animated is fine), WebP, JPG and SVG.
2. Commit and push. The deploy (`npm run deploy`) lists the folder. Each time someone opens their link, one image is picked at random, and it stays the same until they refresh the page.

Notes:

- Images are framed as a white rounded sticker, so they look intentional whether or not the background is transparent. Square images around 256–512 px look best.
- To check locally, run `npm run dev` again after adding files. The folder is listed only at startup.
- Only use images you have the right to publish. Many "scheming emoticon" pictures online are paid stock art.

## 7. Cleaning up

**Delete all data**, at the bottom of the page, removes all participants and their photos and emails, themes, exclusions, event details and assignments. Use it once the exchange is over. It cannot be undone.
