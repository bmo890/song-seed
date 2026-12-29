# SongNook Privacy Policy

**Effective date:** December 29, 2026

SongNook is a songwriting app built on a simple promise: **your music stays yours, on your phone.** There are no accounts, no ads, no analytics and no tracking.

## What stays on your phone

Everything you make in SongNook (recordings, ideas, lyrics, chords, notes, marks and settings) is stored on your device. There is no library sync: we cannot see, open or recover your work, because it never reaches us unless you send something with SongNook Send.

On iPhone, your iCloud backup includes SongNook's data unless you turn that off. On Android, Google's backup can include SongNook's data, but it stops at 25 MB, so it usually can't hold a whole library; use SongNook's own backup for that. Those backups are held by Apple or Google under their policies; we never see them.

When you back up, export or share through your phone's share sheet, the files go only where you choose (Files, iCloud Drive, Google Drive, another app).

## What SongNook sends, and why

SongNook makes a few network requests. None of them carry your name, an account, or anything from your library unless you choose to send it.

- **App updates.** When it opens, the app asks Expo, the service that delivers our updates, whether a newer version of its code is available. This sends the app version, your platform, a random install ID created by the app, and, if the app failed to start last time, the error message.
- **Purchases.** If you buy SongNook Pro, the App Store or Google Play handles the payment. We use RevenueCat to check and restore your purchase. RevenueCat receives an anonymous ID, your device's app-specific identifier, device model, system version, language, store country and your purchase history. We never see your payment details.
- **Word tools.** Word Finder lookups send the word you look up, plus any theme words you add, to Datamuse (English and Spanish) or, for Hebrew, to our own server, which asks Anthropic's Claude and Dicta (a non-profit Hebrew language institute) for suggestions. Our Hebrew server keeps a shared cache of results, with nothing that identifies who looked them up. Your lyrics are never sent.
- **Sending.** When you send with SongNook Send, the app includes a random key it made for this install, so our server can count your free links and, once you buy Pro, ask RevenueCat whether you have it. We keep only a scrambled form of that key, never anything that names you. If you pair a computer's browser with the app (Settings → Data & storage → Send from a computer), we keep that pairing and the browser's name (for example "Chrome on Mac") for 30 days, or until you remove it.
- **Borrowed Words.** This word game loads pages of public-domain books from Project Gutenberg and, for Hebrew, from the Ben-Yehuda Project through our server.
- **Feedback.** If you write to us from Settings → Feedback and feature requests, the app sends your note to our server with the app version, the installed update, your phone's system version and the app's language, so we can understand a problem. It sends no name, no account and no install key. If you add your email address in the line beneath the note, it travels with the note so we can reply, and we use it for nothing else; leave it empty and we can't tell who wrote the note or reply to it. Each note, with the address if you gave one, is also emailed to our own inbox so we read it. We keep notes, and those emailed copies, for up to a year.

## Sharing with SongNook Send

Send hands clips or a whole sketch to someone with a link. Nothing uploads until you tap **Get a link**.

- **What uploads:** only what you picked. Clips, or a sketch as one package, which includes its lyrics, notes, chords, marks and photo, with file names and the optional title, name and message you add.
- **Sealed before it leaves.** Current versions of the app, and the Send web page, encrypt all of that on your device before upload, with a new key for every link. The key travels only in the link itself, in the part after "#", which browsers never send to a server. We store the encrypted files and cannot open them, and neither can Cloudflare. A link opened in the app is opened by the app itself. A link opened in a browser relies on the page our server sends, so for the strongest protection open links in the app. Older app versions that can't encrypt still send as before, protected by HTTPS and Cloudflare's encryption on disk.
- **What we still see:** that a parcel exists, how many files it has and their sizes, what kind of parcel it is (for example clips or a setlist), when it was made and downloaded, and, briefly, the IP addresses involved (see Abuse prevention).
- **Where:** a server we operate (send.songnook.app), hosted by Cloudflare. We don't open, listen to or analyze what you send; we deliver it.
- **Who can see it:** anyone with the full link. Links are long and random, and not listed or searchable anywhere. Share a link only with people you want to have the files. If you lose the link, nobody, including us, can recover the parcel.
- **How long:** every parcel is deleted **7 days** after it is made, files and details both, or as soon as you delete it. Unfinished uploads are cleaned up within a day.
- **What we count:** how many times each file was downloaded, never by whom.

## Deleting your data

- **Your library:** it lives only on your phone. Delete ideas in the app, or remove everything with **Settings → Erase everything**. Deleting the app removes it too (your phone's own backups are managed in its settings).
- **A Send link:** it is deleted automatically **7 days** after you made it. To delete one sooner, open **Settings → Data & storage → Sent links** and choose **Delete link**; the files go at once. For a link made before November 1, 2026, email **bmostudio.dev@gmail.com** with the link; we remove the files and details within 7 days of your request.
- **Paired browsers:** remove one in **Settings → Data & storage → Send from a computer**, or it lapses after 30 days unused.
- **Feedback notes:** a note is tied to you only if you added your email address. Notes are deleted, with their emailed copies, after a year. To have one removed sooner, email us its wording, or the address you gave.
- **Purchase records:** if you bought SongNook Pro, email us and we will ask RevenueCat to delete the purchase history tied to your anonymous ID. The App Store or Google Play keep their own records of the payment under their policies.
- **Everything else:** word lookups are not tied to you, and the IP counters used against abuse expire on their own within about two hours, so there is nothing to delete.

## Abuse prevention

Send, our Hebrew word server and our Borrowed Words server use your device's IP address briefly to limit how often they can be called. These counters expire on their own within about two hours. We keep no log of who sent or looked up what.

## What we collect

Only what is described above. No analytics, no advertising, no tracking, and nothing sold or shared for advertising.

If the app crashes, it writes a diagnostic log **on your device only**, with a short journal of whether each save succeeded (times and outcomes, never your recordings or lyrics). You can send them to us from Settings → About when reporting a problem; nothing is sent automatically.

SongNook keeps a small record of when your free month of Pro began, and of how many free tries of each word game you've used, in your phone's secure storage, so that reinstalling doesn't reset them. They stay on your phone.

## Permissions

- **Microphone:** to record, and for the tuner. Audio is captured only while you record or tune.
- **Notifications:** for the notification that keeps a recording or playback going while the screen is locked.
- **Photos:** the system picker hands SongNook only what you pick: a photo for an idea or a collection's cover, or a video to take its sound. Both stay on your phone unless you send or share them.
- **Location (optional):** only if you turn on Places. As a recording starts, your phone's location is read once and Apple's or Google's service turns it into a neighborhood name. SongNook keeps only the name, on your phone and in your backups; we never receive it.
- **Face ID or fingerprint:** only to confirm Erase everything.
- **Bluetooth and USB (Android):** to record from external microphones and interfaces.

## Children

SongNook is not directed at children under 13 and does not knowingly collect their personal information.

## Changes

If this policy changes, the new version is posted here with a new effective date.

## Contact

Questions, requests, or a Send link being misused: **bmostudio.dev@gmail.com**
