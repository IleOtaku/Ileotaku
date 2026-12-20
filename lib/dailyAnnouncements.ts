/**
 * The daily engagement broadcast: one of these goes to everyone at 12:00 WAT (11:00 UTC), in-app
 * and as a push (people who turned announcements off get the in-app one only). Sent by
 * app/api/cron/daily-announcement, started by .github/workflows/daily-announcement.yml.
 * A Super Admin can pause it from the Announcements tab.
 *
 * The list repeats every 100 days, starting with the first entry on DAILY_START. Keep titles under
 * 60 characters and bodies under 240 so they fit a phone's notification panel, link only to
 * pages inside the app, and no emoji. Pure and client-safe (the admin tab previews it).
 */

export interface DailyAnnouncement {
  title: string;
  body: string;
  link: string;
}

/** WAT is UTC+1 all year (no daylight saving). */
const WAT_OFFSET_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
/** The first day of the cycle (a WAT date): entry 0 goes out on this day. */
export const DAILY_START = "2026-12-21";
/** 12:00 WAT. Runs that start before this hour don't send. */
export const DAILY_SEND_HOUR_UTC = 11;

export const DAILY_ANNOUNCEMENTS: DailyAnnouncement[] = [
  { title: "Reach for a good book today", body: "Hey you, have you read today? Start with a classic: Pride and Prejudice, Frankenstein or Sherlock Holmes. Ten pages is all it takes to fall in.", link: "/classics" },
  { title: "Your feed missed you", body: "New posts, new sounds, new faces. Scroll for five minutes and see what the community made while you were away.", link: "/feed" },
  { title: "One chapter before lunch?", body: "Lunch break is reading break. Pick up where you left off, the story waited for you.", link: "/explore" },
  { title: "Say it with your voice", body: "Typing is overrated. Hold the mic in any chat and send a voice note, with speed controls so your friends can catch every word.", link: "/messages" },
  { title: "Tonight's watch is sorted", body: "Animation on ÍléOtaku: series, shorts and episodes from creators who animate for love. Add one to My List and press play tonight.", link: "/animation" },
  { title: "Write the story only you can tell", body: "The Writing Studio has chapters, drafts, schedules and a reader preview. Your first chapter can be live today.", link: "/creator" },
  { title: "Who's your favourite creator?", body: "Show them some love. A follow, a comment or a gift tells them their work matters, and it keeps them making more.", link: "/feed" },
  { title: "A streak is a promise to yourself", body: "Read something today and keep your streak alive. Even one page counts.", link: "/explore" },
  { title: "AI Shorts are in", body: "Swipe to the AI Shorts tab on the feed for quick stories made with AI, from series to one-off gems. Most are free to watch.", link: "/feed" },
  { title: "Make a sticker out of anything", body: "Found a moment worth keeping? Turn a post into a sticker and drop it in comments and chats.", link: "/stickers" },
  { title: "The classics are calling", body: "Sherlock Holmes, Dracula, The Count of Monte Cristo. Timeless, free, and waiting in the Classics shelf.", link: "/classics" },
  { title: "Draw something today", body: "The Comic Studio has panels, layers and page previews. Post a single page or start a whole series.", link: "/creator" },
  { title: "Start a group chat", body: "Book club, anime gang, study squad. Make a group, name it, and get everyone talking.", link: "/messages" },
  { title: "Your library, anywhere", body: "Platinum members can download chapters and read with no data at all. Perfect for traffic, flights and NEPA moments.", link: "/pricing" },
  { title: "What are you reading right now?", body: "Post it on your feed. Someone out there is looking for exactly that recommendation.", link: "/feed" },
  { title: "Find your next obsession", body: "Search by title, creator, genre or hashtag. Your next favourite series is one search away.", link: "/search" },
  { title: "Collections make you look smart", body: "Group your favourite reads into a collection and share it. Best fantasy, saddest endings, most chaotic heroes.", link: "/profile" },
  { title: "Call them instead", body: "Voice and video calls are built into your chats, with noise cancellation so the generator stays out of the conversation.", link: "/messages" },
  { title: "A sound can start a trend", body: "Tap any sound on a post to see everything made with it, then use it in your own. Trends start with one person.", link: "/feed" },
  { title: "Midday reset", body: "Close the tabs, put the phone on silent for one chapter. Your brain will thank you.", link: "/explore" },
  { title: "Gifts say what likes can't", body: "Loved a chapter or a short? Send the creator a gift. It goes straight into their earnings.", link: "/feed" },
  { title: "Have you met Oba?", body: "Oba is presence: an animated name, an aura around your picture, a crown and an entrance when people open your profile. Be seen.", link: "/pricing#oba" },
  { title: "Schedule it for later", body: "Long-press Send in the app to schedule a message. Birthday wishes at midnight, reminders at 7am, without staying awake.", link: "/messages" },
  { title: "Monsters, myths and mystery", body: "Frankenstein, Dracula and The Strange Case of Dr Jekyll and Mr Hyde are free in Classics. Read them with the lights on.", link: "/classics" },
  { title: "Post a story", body: "Stories disappear in 24 hours, so post the messy, the funny and the behind-the-scenes. Your followers are waiting.", link: "/feed" },
  { title: "Readers become writers", body: "Every writer started as a reader who thought: I can do this. Open the studio and prove yourself right.", link: "/creator" },
  { title: "Comment with a voice note", body: "Reply to any post with your voice, a GIF or a sticker. Comments are a conversation, not a chore.", link: "/feed" },
  { title: "Ten-minute adventure", body: "Pick a short story, set a ten-minute timer, and travel somewhere else before your next meeting.", link: "/classics" },
  { title: "Invite a friend", body: "Reading is better with company. Share your invite link and bring your friends onto ÍléOtaku.", link: "/profile" },
  { title: "Behind every series is a person", body: "Open a creator's profile, read their story, and follow them for every new chapter.", link: "/explore" },
  { title: "Read in the dark, kindly", body: "Platinum reader themes like Midnight and Sakura are easy on your eyes after dark.", link: "/pricing" },
  { title: "Your feed, your taste", body: "The more you like, save and finish, the better your For You feed gets. Teach it what you love today.", link: "/feed" },
  { title: "Make an AI Short series", body: "Got a story idea? Publish it as AI Shorts in parts. Viewers can binge the whole series and follow for the next one.", link: "/creator" },
  { title: "A love story from 1813", body: "Elizabeth Bennet still has the sharpest tongue in literature. Pride and Prejudice is free in Classics.", link: "/classics" },
  { title: "Pin the chats that matter", body: "Swipe a chat in your inbox to pin it to the top. Family, best friend, the group that never sleeps.", link: "/messages" },
  { title: "Stuck on what to watch?", body: "Browse Animation by genre and find something new for tonight.", link: "/animation/browse" },
  { title: "Your profile is your stage", body: "Add a bio, a cover and your favourite series. First impressions start on your profile.", link: "/profile" },
  { title: "Quiet hours, loud stories", body: "The best plot twists are waiting in today's new chapters. Go find them.", link: "/explore" },
  { title: "Some things are view-once", body: "Send a photo, a video or even a text as view-once. They see it once, then it's gone.", link: "/messages" },
  { title: "Support creators, unlock more", body: "Premium chapters keep creators going. Unlock one with coins or Platinum credits and see what's next.", link: "/explore" },
  { title: "Have you finished a book this month?", body: "There's still time. Pick a short classic and finish it before the month runs out.", link: "/classics" },
  { title: "Repost what you love", body: "Found a post your followers need to see? Repost it and give the creator a bigger audience.", link: "/feed" },
  { title: "Comics, panel by panel", body: "Open a comic and swipe through. Some of the best art on the internet is being made right here.", link: "/explore" },
  { title: "Make a pack, sell a pack", body: "Creators can design flair and sticker packs for the store. Your art on everyone's profile.", link: "/packs" },
  { title: "Stretch, sip water, read a page", body: "A short break for your eyes and your mind. The story will still be there, but so will you, refreshed.", link: "/explore" },
  { title: "Platinum pays for itself", body: "Monthly credits for premium chapters, no ads, early access, offline reading and longer voice notes. All for less than a plate of suya.", link: "/pricing" },
  { title: "Adventure on the high seas", body: "Treasure Island and Moby-Dick are free in Classics. Pack your bags, pirate.", link: "/classics" },
  { title: "Who viewed your story?", body: "Post a story today and see who stopped by. Everyone loves a little attention.", link: "/feed" },
  { title: "Be the first comment", body: "New posts drop all day. Be the first to comment and start the conversation.", link: "/feed" },
  { title: "Early chapters, early gist", body: "Some creators release chapters early to Platinum members. Be the one who knows what happens next.", link: "/pricing" },
  { title: "Finish what you started", body: "Remember that series you stopped halfway? The ending is waiting for you.", link: "/explore" },
  { title: "Your words could be on a shelf", body: "Publish your book on ÍléOtaku. Verified creators can earn from their work through chapters, credits and gifts.", link: "/creator" },
  { title: "Tag it so people find it", body: "Add hashtags to your posts. It's how readers who love what you love will find you.", link: "/feed" },
  { title: "Little Women, big hearts", body: "Four sisters, one house, endless drama. Little Women is free in Classics.", link: "/classics" },
  { title: "Call your reading buddy", body: "Start a video call and read the same chapter together. Spoilers are only allowed after the last page.", link: "/messages" },
  { title: "Make Monday lighter", body: "A funny short, a good chapter, a friendly chat. Pick one and start the week well.", link: "/feed" },
  { title: "Choose your aura", body: "Halo, Embers, Petals, Lightning, Orbit or the Kente Crown. Oba members wear them everywhere their picture shows.", link: "/pricing#oba" },
  { title: "Save it for later", body: "Bookmark posts and chapters you want to come back to. Your future self will thank you.", link: "/feed" },
  { title: "Every page is a small trip", body: "Where do you want to go today? Victorian London, a pirate ship or a spaceship? Classics and creator series have you covered.", link: "/explore" },
  { title: "Animators, your stage is ready", body: "Upload episodes, add subtitles and artwork in the Animation Studio, and let viewers binge your series.", link: "/creator" },
  { title: "Sound on", body: "Some posts are better heard. Turn your sound up and scroll for a few minutes.", link: "/feed" },
  { title: "Gothic nights", body: "Wuthering Heights and Jane Eyre: wild moors, locked rooms and love that refuses to behave. Free in Classics.", link: "/classics" },
  { title: "Your chats, your style", body: "Reply to a specific message, react with a double tap and keep the conversation flowing.", link: "/messages" },
  { title: "Find your people", body: "Follow readers who like what you like. A good feed is built from good people.", link: "/search" },
  { title: "Weekend plan: one series, start to finish", body: "Pick a completed series and binge it this weekend. No cliffhanger waits.", link: "/explore" },
  { title: "Your name, in gold", body: "Royal Gold, Aurora, Harmattan Fire, Lagos Neon, Kente. With Oba, your name lights up in every comment.", link: "/pricing#oba" },
  { title: "Draw your first page", body: "You don't need to be a pro. Post one comic page and let the community cheer you on.", link: "/creator" },
  { title: "No ads. Just stories.", body: "Platinum removes every ad, on every page and in the reader. Read without interruptions.", link: "/pricing" },
  { title: "The original detective", body: "Sherlock Holmes notices everything. Read The Adventures of Sherlock Holmes free and see if you can solve it first.", link: "/classics" },
  { title: "Show us your workspace", body: "Where do you read, write or draw? Post a photo of your corner of the world.", link: "/feed" },
  { title: "Gift a member, make a fan", body: "Gifts on posts and chapters go to the creator's earnings. A small gift makes a big day.", link: "/feed" },
  { title: "A chapter a day keeps boredom away", body: "Today's challenge: read one chapter of something new. Report back in the comments.", link: "/explore" },
  { title: "Group chats got a glow-up", body: "Pin messages, reply to anyone, send voice notes and stickers. Your group chat deserves the best.", link: "/messages" },
  { title: "Read the book before the movie", body: "So many classics became films. Read the original first and decide which is better.", link: "/classics" },
  { title: "Your stats, your story", body: "Platinum shows your streaks, pages read and favourite genres. See what kind of reader you really are.", link: "/pricing" },
  { title: "One post, endless reach", body: "Share your art, your thoughts or a short clip today. Someone needs exactly what you'll post.", link: "/feed" },
  { title: "Get the app", body: "The ÍléOtaku Android app has calls, notifications with quick reply and everything else you love. Download it from the site.", link: "/download-app" },
  { title: "Fantasy worlds await", body: "Dragons, kingdoms and chosen ones. Search fantasy and fall into a new world today.", link: "/search" },
  { title: "Writers, schedule your drops", body: "Set a release schedule in the studio so readers know when the next chapter lands. Consistency builds fans.", link: "/creator" },
  { title: "Make an entrance", body: "Coronation, Thunderclap, Petal Storm, Talking Drums or Dragon Flight. Oba members arrive in style when people open their profile.", link: "/pricing#oba" },
  { title: "Less scroll, more soul", body: "Swap ten minutes of scrolling for ten minutes of reading today. Small swaps, big difference.", link: "/classics" },
  { title: "Who's online?", body: "Your friends might be online right now. Say hi, send a sticker, start something.", link: "/messages" },
  { title: "Ask the community", body: "Looking for a recommendation? Post your question with a hashtag and let readers answer.", link: "/feed" },
  { title: "Time travel, the Victorian way", body: "H. G. Wells wrote The Time Machine in 1895. Read it free and see what he imagined our future would be.", link: "/classics" },
  { title: "Your earnings, your bank", body: "Verified creators get paid straight to their own bank account. Set up your payout details in your creator dashboard.", link: "/creator" },
  { title: "Find a new animation", body: "Short films, series and fan favourites. Open Animation and find something new to love.", link: "/animation" },
  { title: "Listen while you scroll", body: "Voice notes keep playing while you browse, with speed control up to 2x. Catch up on every chat faster.", link: "/messages" },
  { title: "A thank-you goes a long way", body: "Tell a creator what their work meant to you. Comments like that are why they keep going.", link: "/explore" },
  { title: "Wear your style for good", body: "Flair packs are yours to keep forever, with or without a membership. Visit the pack store.", link: "/packs" },
  { title: "Rainy day reading", body: "Grab a blanket and something warm. Today is a good day for a long chapter.", link: "/explore" },
  { title: "Say it in a sticker", body: "Words not enough? Send a sticker. Browse stickers made by the community.", link: "/stickers" },
  { title: "Advertise to readers who care", body: "Running a business or promoting your work? Reach the ÍléOtaku community with in-house ads you control.", link: "/advertise" },
  { title: "The Odyssey, still undefeated", body: "The original road trip, three thousand years old and still a page-turner. Free in Classics.", link: "/classics" },
  { title: "Members get more", body: "Platinum and Oba members get longer stories, longer voice notes and longer videos. Say everything you meant to say.", link: "/members" },
  { title: "Tell us what to build next", body: "Got an idea that would make ÍléOtaku better? Send it through Help. We read every one.", link: "/help" },
  { title: "Something new is trending", body: "Open the feed and see what everyone is talking about today.", link: "/feed" },
  { title: "A poem before bed", body: "Short, sweet and free. End your day with a few lines from the classics.", link: "/classics" },
  { title: "Your series deserves a trailer", body: "Add a trailer to your series in the studio. A good trailer turns visitors into readers.", link: "/creator" },
  { title: "Ghost stories after dark", body: "The Turn of the Screw and The Legend of Sleepy Hollow are free in Classics. Read them tonight, if you dare.", link: "/classics" },
  { title: "You made it to day 100", body: "Thank you for reading, writing, drawing and chatting with us. Here's to the next hundred days on ÍléOtaku.", link: "/explore" },
];

/** The WAT calendar date ("YYYY-MM-DD") at `now`. */
export function watDate(now: number): string {
  return new Date(now + WAT_OFFSET_MS).toISOString().slice(0, 10);
}

/** Which entry goes out on a WAT date. */
export function dailyIndex(date: string): number {
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${DAILY_START}T00:00:00Z`)) / DAY_MS);
  const n = DAILY_ANNOUNCEMENTS.length;
  return ((days % n) + n) % n;
}

export function dailyAnnouncementFor(date: string): DailyAnnouncement & { index: number; date: string } {
  const index = dailyIndex(date);
  return { ...DAILY_ANNOUNCEMENTS[index], index, date };
}

/** The next `count` days' messages from `now` (today first if it hasn't gone out yet), for the admin preview. */
export function upcomingDaily(now: number, count = 7): (DailyAnnouncement & { index: number; date: string })[] {
  const today = watDate(now);
  const pastNoon = new Date(now + WAT_OFFSET_MS).getUTCHours() >= DAILY_SEND_HOUR_UTC + 1;
  const first = Date.parse(`${today}T00:00:00Z`) + (pastNoon ? DAY_MS : 0);
  return Array.from({ length: count }, (_, i) => dailyAnnouncementFor(new Date(first + i * DAY_MS).toISOString().slice(0, 10)));
}
