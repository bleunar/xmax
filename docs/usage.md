# Admin guide

Everything happens on one page: `https://<your-host>/controller`.

The page is a single column of five numbered steps, in dark mode: Participants, Gift themes, Event details, Draw and Send. Work down the list.

- A step's number turns **green** when it's done, **amber** when it needs attention (a theme count that doesn't match, warnings in the draw, a failed email), and is outlined when it's the next one to do. The count on the right of each step says where it stands, such as "3 of 4".
- The top right corner always shows the overall status: *Setting up*, *Drawn, not sent*, or *Sent x of n*.
- Messages and errors pop up at the top of the screen. Success messages fade on their own. Click an error to dismiss it.
- **Reset or delete** sits at the very bottom, away from the everyday buttons.

## 1. Participants and invitations

There are two ways to build the list, and you can mix them:

- **Invite people** (the default). Add each person's name and email, then press **Send invitations**. They get an email with a private link to a short page where they answer **Yes, I'm in** or **I can't make it**. Only people who say yes are drawn.
- **Add people as already confirmed.** Tick *Already confirmed* before pressing **Add**. No email is sent, and they go straight into the draw. Use this for people who already told you yes.

Each person shows one of these answers under their email:

| Answer | Meaning |
|---|---|
| Not invited yet | Added, but no invitation sent yet |
| Invited, waiting | Invitation sent, no answer yet |
| Confirmed | Said yes (or you confirmed for them) |
| Declined | Said no (or you declined for them). Not drawn |
| Invitation failed | Gmail rejected the email. Hover the status to see why |

What you can do:

- **Send invitations** emails everyone who hasn't been invited. **Remind *n* people** emails only people who were invited but haven't answered. Neither sends anything twice by accident.
- **Confirm**, **Decline** and **Reopen** change a person's answer for them, for example when someone replies by text. Reopen clears an answer, so they can answer again from the same link. Confirming asks for a nickname if they don't have one.
- **Preview the invitation page** shows the page with sample data.
- An answer is **final** for the invitee: reopening their link only shows what they chose. You are the only one who can change it.
- **The draw waits for everyone.** While anyone is still waiting, drawing is refused. Confirm, decline or remove them first.
- **Answers close once a draw exists.** The invitation page then says sign-ups are closed. Reset the draw to reopen them.

**What invitees can do** (two settings under the list, both off by default):

- *Choose their own nickname.* Off: you type each nickname when you add the person, and the invitation page only asks yes or no. On: you can leave the nickname empty, and the page asks for one (prefilled with what you typed or their first name).
- *Upload their own photo.* Off: only you can add photos. On: the page offers an optional photo, with the same cropping and location stripping as below.

Add each person with:

- **Name**: shown in the controller and in the greeting of their own email ("Hi Ana!"). Their giver never sees it.
- **Nickname**: what their giver sees as the headline of the reveal. Their full name appears under it. Required, unless invitees may choose their own.
- **Photo** (optional but recommended): click the circle next to a name and pick a picture, or take one on a phone. The photo is shown to their giver when the partner is revealed. Without one, the reveal shows their initials instead. The picture is cropped to a square, shrunk and stripped of location data in your browser before it is uploaded. Photos can be changed or removed at any time, even after sending, and **Remove photo** next to the person takes it off.
- **Email**: where their link is sent. Each email can appear only once.

Only the person who drew someone ever sees that person's photo.

To fix a misspelled name, click **Rename** next to the person, edit it and press **Save** (Esc or **Cancel** keeps the old one). This works at any time, even after sending, and it keeps the draw. For any other typo, such as the email, click **Remove** and add them again.

## 2. Gift themes

Add exactly as many themes as there are confirmed participants. The counter shows "*x* of *n*": green when it matches, amber when it doesn't. Each giver gets one theme at random, and each theme is used once.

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

## 7. Cleaning up

**Delete all data**, at the bottom of the page, removes all participants and their photos and emails, themes, exclusions, event details and assignments. Use it once the exchange is over. It cannot be undone.
