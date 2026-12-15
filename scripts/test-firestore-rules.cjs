/* Security regression tests run only against demo-project Firestore emulator. */
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, query, orderBy, where, writeBatch, increment, arrayUnion, arrayRemove, serverTimestamp, Timestamp, deleteField } = require("firebase/firestore");

(async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-ileotaku",
    firestore: { rules: fs.readFileSync("firestore.rules", "utf8") },
  });
  try {
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db,"users","creator"), {
        isCreator: true, isVerified: true, verifiedType: "creator", isAdmin: false, isFounder: false,
        coins: 0, role: "reader", tier: "free", streakDays: [],
      });
      await setDoc(doc(db,"users","reader"), {
        isVerified: false, isAdmin: false, isFounder: false,
        coins: 10, role: "reader", tier: "free", streakDays: [],
      });
      await setDoc(doc(db,"users","refund-held"), {
        isVerified: false, isAdmin: false, isFounder: false,
        coins: 10, paidCoins: 10, bonusCoins: 0,
        role: "reader", tier: "free", streakDays: [],
      });
      await setDoc(doc(db,"coinWalletControls","refund-held"), {
        coinRefundHold: true, coinRefundHoldCount: 1, coinRefundReviewRequired: true,
      });
      await setDoc(doc(db,"users","admin"), { isAdmin: true, adminType: "super", coins: 0 });
      await setDoc(doc(db,"creatorWorks","work"), { creatorId: "creator", status: "published", title: "Demo" });
      await setDoc(doc(db,"creatorWorks","pending-work"), { creatorId: "creator", status: "pending", title: "Private" });
      await setDoc(doc(db,"creatorFeed","poll-security"), {
        uid:"creator",type:"poll",content:"Who wins?",forYouEligible:false,
        options:[{text:"A", votes:0, votedBy:[]},{text:"B", votes:0, votedBy:[]}]
      });
      await setDoc(doc(db,"series","pending-work","draftChapters","sample"), { chapterNumber:1, title:"Review draft", images:[], content:"Draft", coinPrice:0, savedAt:"2026-10-10" });
      await setDoc(doc(db,"conversations","group"), {
        type:"group", creatorUid:"creator", participants:["creator","reader"],
        adminUids:["creator"], participantNames:{creator:"Creator",reader:"Reader"},
        memberTags:{}, lastMessage:"", unreadCounts:{reader:0,creator:0}
      });
      await setDoc(doc(db,"conversations","private"), {
        type:"direct", participants:["creator","reader"], lastMessage:""
      });
      await setDoc(doc(db,"publishedSeries","work"), {
        authorId: "creator", isClassic: false, source: "creator", chapterCount: 6,
      });
      await setDoc(doc(db,"publishedSeries","mature"), {
        authorId:"creator", source:"creator", ageRating:"R", chapterCount:1,
      });
      await setDoc(doc(db,"series","mature","chapters","first"), {
        chapterNumber:1, status:"published", coinPrice:0,
        content:"restricted story", images:[],
      });
      await setDoc(doc(db,"series","work","chapters","first"), {
        chapterNumber: 1, status: "published", coinPrice: 0, content: "free story", images: [],
      });
      await setDoc(doc(db,"series","work","chapters","paid"), {
        chapterNumber: 6, status: "published", coinPrice: 10, content: "paid secret", images: [],
      });
      await setDoc(doc(db,"stickerPacks","free"), { price: 0, isOfficial: true, downloads: 0 });
      await setDoc(doc(db,"stickerPacks","paid"), { price: 10, isOfficial: true, downloads: 0 });
      await setDoc(doc(db,"profileVisits","reader","visitors","creator"), {
        visitorUid:"creator", isAnonymous:true, visitedAt:new Date(),
      });
    });
    const anon = env.unauthenticatedContext().firestore();
    const reader = env.authenticatedContext("reader").firestore();
    const refundHeld = env.authenticatedContext("refund-held").firestore();
    const creator = env.authenticatedContext("creator").firestore();
    const admin = env.authenticatedContext("admin").firestore();

    // Creator downgrades and eligibility cannot be bypassed with raw client writes.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","revoked"), {isCreator:false,isPublisher:false,role:"reader",creatorAccessRevoked:true});
      await setDoc(doc(ctx.firestore(),"creatorAccess","revoked"), {revoked:true});
      await setDoc(doc(ctx.firestore(),"users","sub-admin"), {isAdmin:true,adminType:"sub"});
      await setDoc(doc(ctx.firestore(),"verificationApplications","reader"), {uid:"reader",status:"pending"});
    });
    const revoked = env.authenticatedContext("revoked").firestore();
    const subAdmin = env.authenticatedContext("sub-admin").firestore();
    await assertFails(updateDoc(doc(revoked,"users","revoked"), {isCreator:true}));

    await assertFails(updateDoc(doc(admin,"users","revoked"), {isVerified:true,verifiedType:"creator"}));
    await assertFails(updateDoc(doc(revoked,"users","revoked"), {creatorAccessRevoked:false,isCreator:true}));
    await assertFails(updateDoc(doc(admin,"users","revoked"), {creatorAccessRevoked:false,isCreator:true}));
    await assertFails(updateDoc(doc(subAdmin,"users","creator"), {isCreator:false}));
    await assertFails(setDoc(doc(revoked,"creatorAccess","revoked"), {revoked:false}));
    await assertFails(setDoc(doc(reader,"verificationApplications","new"), {uid:"reader",status:"approved"}));
    await assertFails(updateDoc(doc(admin,"verificationApplications","reader"), {status:"approved"}));
    await assertFails(setDoc(doc(reader,"creatorWorks","reader-not-creator"), {creatorId:"reader",status:"pending",earnings:0,views:0}));
    await assertFails(setDoc(doc(revoked,"creatorAccountAudit","forged"), {action:"restore"}));
    // Monetisation is granted only by the server: no self-grant, no admin client write, no direct
    // access to the server record or the audience counter.
    await assertFails(updateDoc(doc(creator,"users","creator"), {monetized:true}));
    await assertFails(updateDoc(doc(admin,"users","creator"), {monetized:true}));
    await assertFails(setDoc(doc(creator,"creatorMonetization","creator"), {status:"active"}));
    await assertFails(getDoc(doc(creator,"creatorMonetization","creator")));
    await assertFails(setDoc(doc(reader,"creatorAudience","creator","people","reader"), {via:"chapter"}));
    await assertFails(setDoc(doc(reader,"creatorAudience","creator"), {count:1000}));
    await assertSucceeds(updateDoc(doc(creator,"users","creator"), {bio:"Still editable"}));
    // Deleting/recreating the profile cannot evade a UID-level access restriction.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","revoked"), {isCreator:false,isPublisher:false,role:"reader"});
    });
    await assertFails(updateDoc(doc(revoked,"users","revoked"), {isCreator:true}));

    // Poll votes must pass through the authenticated server endpoint.
    const maliciousOptions = [{text:"A",votes:9999,votedBy:["reader","admin"]},{text:"B",votes:0,votedBy:[]}];
    await assertFails(setDoc(doc(reader,"creatorFeed","poll-forged-at-creation"), {
      uid:"reader", type:"poll", forYouEligible:true, options:maliciousOptions
    }));
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","poll-clean-at-creation"), {
      uid:"reader", type:"poll", forYouEligible:true,
      options:[{text:"A", votes:0, votedBy:[]}, {text:"B", votes:0, votedBy:[]}]
    }));
    // A text post cannot smuggle in fake options and later switch its type to poll.
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","poll-smuggled-as-text"), {
      uid:"reader", type:"text", forYouEligible:true, options:maliciousOptions
    }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","poll-smuggled-as-text"), {type:"poll"}));
    await assertFails(updateDoc(doc(reader,"creatorFeed","poll-security"), {options:maliciousOptions}));
    await assertFails(updateDoc(doc(creator,"creatorFeed","poll-security"), {options:maliciousOptions}));
    await assertSucceeds(updateDoc(doc(admin,"creatorFeed","poll-security"), {options:maliciousOptions}));

    // No public access to pending submissions or review chapters.
    await assertFails(getDoc(doc(anon,"creatorWorks","pending-work")));
    await assertFails(getDoc(doc(reader,"creatorWorks","pending-work")));
    await assertSucceeds(getDoc(doc(creator,"creatorWorks","pending-work")));
    await assertSucceeds(getDoc(doc(admin,"creatorWorks","pending-work")));
    await assertSucceeds(getDoc(doc(anon,"creatorWorks","work")));
    await assertSucceeds(getDoc(doc(creator,"series","pending-work","draftChapters","sample")));
    await assertSucceeds(getDoc(doc(admin,"series","pending-work","draftChapters","sample")));
    await assertFails(getDoc(doc(reader,"series","pending-work","draftChapters","sample")));
    await assertSucceeds(setDoc(doc(creator,"series","pending-work","draftChapters","second"), {
      chapterNumber:2,title:"More to review",coinPrice:0,images:[],content:"Sample",savedAt:"2026-10-10"
    }));
    await assertFails(setDoc(doc(reader,"series","pending-work","draftChapters","forged"), {
      chapterNumber:2,title:"Forged",coinPrice:0,images:[]
    }));
    await assertSucceeds(getDoc(doc(anon,"series","work","chapters","first")));
    await assertFails(getDoc(doc(anon,"series","mature","chapters","first")));
    await assertFails(getDoc(doc(reader,"series","mature","chapters","first")));

    // Age protection: the old self-declared flag unlocks nothing; the server-only age fields can't
    // be written by anyone from a browser (admins included); explicit chapters need an
    // admin-checked ID plus the reader's own opt-in.
    await assertSucceeds(updateDoc(doc(reader,"users","reader"), {isAdult:true, birthYear:1990}));
    await assertFails(getDoc(doc(reader,"series","mature","chapters","first")));
    for (const forged of [
      {adultVerifiedAt:"2026-01-01T00:00:00Z"}, {ageConfirmedAt:"2026-01-01T00:00:00Z"},
      {adultFrom:"2000-01-01T00:00:00Z"}, {ageBlocked:false, adultVerification:{status:"pending",submittedAt:"x"}},
    ]) {
      await assertFails(updateDoc(doc(reader,"users","reader"), forged));
      await assertFails(updateDoc(doc(admin,"users","reader"), forged));
    }
    await assertFails(setDoc(doc(env.authenticatedContext("fresh-age").firestore(),"users","fresh-age"), {
      uid:"fresh-age", role:"reader", tier:"free", coins:0, adultVerifiedAt:"2026-01-01T00:00:00Z",
    }));
    await assertSucceeds(updateDoc(doc(reader,"users","reader"), {showExplicit:true}));
    await assertFails(getDoc(doc(reader,"series","mature","chapters","first")), "opt-in alone isn't enough");
    await env.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(),"users","reader"), {adultVerifiedAt:"2026-12-01T00:00:00Z", ageConfirmedAt:"2026-11-01T00:00:00Z"});
      await setDoc(doc(ctx.firestore(),"ageRecords","reader"), {birthDate:"1990-05-05"});
      await setDoc(doc(ctx.firestore(),"ageAudit","a1"), {uid:"reader",action:"approve"});
    });
    await assertSucceeds(getDoc(doc(reader,"series","mature","chapters","first")));
    await assertSucceeds(updateDoc(doc(reader,"users","reader"), {showExplicit:false}));
    await assertFails(getDoc(doc(reader,"series","mature","chapters","first")), "switched off again");
    await assertSucceeds(updateDoc(doc(reader,"users","reader"), {bio:"age fields untouched"}));
    await assertFails(updateDoc(doc(reader,"users","reader"), {adultVerifiedAt:null}), "can't clear it either");
    await assertFails(getDoc(doc(reader,"ageRecords","reader")), "your own date of birth record is server-only");
    await assertFails(setDoc(doc(reader,"ageRecords","reader"), {birthDate:"1980-01-01"}));
    await assertSucceeds(getDoc(doc(admin,"ageRecords","reader")));
    await assertFails(setDoc(doc(admin,"ageRecords","reader"), {birthDate:"1980-01-01"}));
    await assertFails(getDoc(doc(reader,"ageAudit","a1")));
    await assertSucceeds(getDoc(doc(admin,"ageAudit","a1")));
    await assertFails(getDoc(doc(reader,"ageUploadQuotas","reader_2026-12-13")));
    await env.withSecurityRulesDisabled(async ctx => {
      await updateDoc(doc(ctx.firestore(),"users","reader"), {adultVerifiedAt:deleteField(), ageConfirmedAt:deleteField(), showExplicit:deleteField(), isAdult:deleteField(), birthYear:deleteField(), bio:deleteField()});
    });
    await assertFails(getDoc(doc(anon,"series","work","chapters","paid")));
    await assertFails(getDoc(doc(reader,"series","work","chapters","paid")));
    await assertSucceeds(getDoc(doc(creator,"series","work","chapters","paid")));
    await assertFails(getDocs(query(collection(reader,"series","work","chapters"),orderBy("chapterNumber"))));
    // Licensed/public-domain works are free to read directly until an admin sets a fixed price;
    // then chapters 6+ need an unlock like any paid chapter (chapters 1-5 stay free).
    await env.withSecurityRulesDisabled(async ctx => {
      const d = ctx.firestore();
      await setDoc(doc(d,"publishedSeries","classic"), { authorId:"", isClassic:true, source:"public_domain", chapterCount:6 });
      await setDoc(doc(d,"publishedSeries","open"), { authorId:"", isClassic:false, source:"open_license", license:"CC BY 4.0", chapterCount:6 });
      for (const id of ["classic","open"]) {
        await setDoc(doc(d,"series",id,"chapters","c1"), { chapterNumber:1, status:"published", coinPrice:0, content:"free", images:[] });
        await setDoc(doc(d,"series",id,"chapters","c6"), { chapterNumber:6, status:"published", coinPrice:0, content:"sixth", images:[] });
      }
    });
    await assertSucceeds(getDoc(doc(anon,"series","classic","chapters","c6")), "unpriced classic stays free");
    await assertSucceeds(getDoc(doc(anon,"series","open","chapters","c6")), "unpriced open-licence comic stays free");
    await env.withSecurityRulesDisabled(async ctx => {
      for (const id of ["classic","open"]) await updateDoc(doc(ctx.firestore(),"publishedSeries",id), { pricingMode:"fixed", fixedChapterPrice:3 });
      await setDoc(doc(ctx.firestore(),"users","reader","unlocked","creator:classic:c6"), { unlockedVia:"coins" });
    });
    await assertFails(getDoc(doc(anon,"series","classic","chapters","c6")), "priced classic is locked");
    await assertFails(getDoc(doc(anon,"series","open","chapters","c6")), "priced open-licence comic is locked");
    await assertFails(getDoc(doc(reader,"series","open","chapters","c6")), "not unlocked");
    await assertSucceeds(getDoc(doc(reader,"series","classic","chapters","c6")), "unlocked reader");
    await assertSucceeds(getDoc(doc(anon,"series","classic","chapters","c1")), "first five stay free");
    await assertFails(updateDoc(doc(reader,"publishedSeries","classic"), { pricingMode:"free" }));
    // Platinum early access: nobody reads an early chapter directly until the window ends (members
    // read through the API), and an author can't lock a chapter away for more than about a week.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"series","work","chapters","early"), {
        chapterNumber: 2, status: "published", coinPrice: 0, content: "early secret", images: [],
        earlyAccessUntil: Timestamp.fromMillis(Date.now() + 2 * 86400000),
      });
      await setDoc(doc(ctx.firestore(),"series","work","chapters","early-over"), {
        chapterNumber: 3, status: "published", coinPrice: 0, content: "now public", images: [],
        earlyAccessUntil: Timestamp.fromMillis(Date.now() - 3600000),
      });
    });
    await assertFails(getDoc(doc(anon,"series","work","chapters","early")));
    await assertFails(getDoc(doc(reader,"series","work","chapters","early")));
    await assertSucceeds(getDoc(doc(creator,"series","work","chapters","early")));
    await assertSucceeds(getDoc(doc(reader,"series","work","chapters","early-over")));
    await assertSucceeds(setDoc(doc(creator,"series","work","chapters","new-early"), {
      chapterNumber: 4, status: "published", coinPrice: 0, title: "", images: [],
      earlyAccessUntil: Timestamp.fromMillis(Date.now() + 3 * 86400000),
    }));
    await assertFails(setDoc(doc(creator,"series","work","chapters","forever-early"), {
      chapterNumber: 4, status: "published", coinPrice: 0, title: "", images: [],
      earlyAccessUntil: Timestamp.fromMillis(Date.now() + 30 * 86400000),
    }));

    // Gifts: only the server writes a gift (after spending the coins). Clients can't forge a gift
    // comment or DM, bolt a gift onto their comment, inflate a post's gift total, or touch stats.
    const forgedGift = { id: "throne", name: "Oba's Throne", emoji: "👑", coins: 250000, quantity: 1, tier: "mythic", toUid: "creator", gifterLevel: 8 };
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","poll-security","comments","plain"), { uid: "reader", text: "nice", likes: [], createdAt: "2026-12-07" }));
    await assertFails(setDoc(doc(reader,"creatorFeed","poll-security","comments","forged-gift"), { uid: "reader", text: "x", gift: forgedGift, likes: [], createdAt: "2026-12-07" }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","poll-security","comments","plain"), { gift: forgedGift }));
    await assertFails(setDoc(doc(reader,"conversations","private","messages","forged-gift"), { senderId: "reader", text: "x", gift: forgedGift, createdAt: "2026-12-07" }));
    await assertSucceeds(setDoc(doc(reader,"conversations","private","messages","plain"), { senderId: "reader", text: "hi", createdAt: "2026-12-07" }));
    await assertFails(updateDoc(doc(creator,"creatorFeed","poll-security"), { giftCoins: 999999 }));
    await assertFails(updateDoc(doc(creator,"creatorFeed","poll-security"), { tipCount: 999999 }));
    await assertFails(setDoc(doc(creator,"giftStats","creator"), { receivedCoins: 1e9 }));
    await assertFails(setDoc(doc(reader,"giftStats","creator","supporters","reader"), { coins: 1e9 }));
    await assertSucceeds(getDoc(doc(anon,"giftStats","creator")));

    // Anonymous chapter readers may increment daily analytics exactly once per write,
    // but cannot reset or forge the counter/date.
    await assertSucceeds(setDoc(doc(anon,"analytics","work","daily","2026-11-04"), {
      date:"2026-11-04", reads:1
    }));
    await assertSucceeds(updateDoc(doc(anon,"analytics","work","daily","2026-11-04"), { reads:2 }));
    await assertFails(updateDoc(doc(anon,"analytics","work","daily","2026-11-04"), { reads:999 }));
    await assertFails(updateDoc(doc(anon,"analytics","work","daily","2026-11-04"), { date:"2026-11-05" }));
    await assertFails(setDoc(doc(anon,"analytics","work","daily","2026-11-05"), {
      date:"2026-11-04", reads:1
    }));

    // Feed delivery tiers: browsers cannot grant themselves high-resolution processing.
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","reader-standard"), {
      uid:"reader",forYouEligible:true,boostLevel:0,boostExpiresAt:null,videoResolution:"480p"
    }));
    await assertFails(setDoc(doc(reader,"creatorFeed","reader-fake-4k"), {
      uid:"reader",forYouEligible:true,boostLevel:0,boostExpiresAt:null,videoResolution:"4k"
    }));
    await assertFails(setDoc(doc(creator,"creatorFeed","creator-fake-photo-2k"), {
      uid:"creator",forYouEligible:true,boostLevel:0,boostExpiresAt:null,imageResolution:"2k"
    }));
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","platinum-publisher"), {
        isPlatinum:true,isBanned:false,coins:0,role:"reader",tier:"free"
      });
    });
    const platinum = env.authenticatedContext("platinum-publisher").firestore();
    await assertSucceeds(setDoc(doc(platinum,"creatorFeed","platinum-4k"), {
      uid:"platinum-publisher",forYouEligible:true,boostLevel:0,boostExpiresAt:null,videoResolution:"4k"
    }));

    await assertFails(updateDoc(doc(reader,"creatorFeed","reader-standard"), { videoResolution:"4k" }));
    await assertSucceeds(updateDoc(doc(platinum,"creatorFeed","platinum-4k"), { videoResolution:"2k" }));


    // Content ratings (lib/contentRatings.ts): rated posts start pending, only moderators approve,
    // explicit needs an ID-checked author, and an author may raise but never lower a rating.
    const ratedBase = { forYouEligible:true, boostLevel:0, boostExpiresAt:null };
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","rated-mature"), { ...ratedBase, uid:"reader", maturity:"mature", maturityReview:"pending" }));
    await assertFails(setDoc(doc(reader,"creatorFeed","rated-self-approved"), { ...ratedBase, uid:"reader", maturity:"mature", maturityReview:"approved" }), "no self-approval");
    await assertFails(setDoc(doc(reader,"creatorFeed","rated-skipped-queue"), { ...ratedBase, uid:"reader", maturity:"mature" }), "rated posts must be queued");
    await assertFails(setDoc(doc(reader,"creatorFeed","rated-bogus"), { ...ratedBase, uid:"reader", maturity:"spicy", maturityReview:"pending" }));
    await assertFails(setDoc(doc(reader,"creatorFeed","rated-explicit-unverified"), { ...ratedBase, uid:"reader", maturity:"explicit", maturityReview:"pending" }), "explicit needs an ID-checked author");
    await assertFails(setDoc(doc(reader,"creatorFeed","rated-pre-locked"), { ...ratedBase, uid:"reader", maturityLockedAt:"2026-12-14" }));
    await assertFails(setDoc(doc(reader,"creatorFeed","rated-pre-removed"), { ...ratedBase, uid:"reader", moderationRemovedAt:"2026-12-14" }));
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","verified-adult"), { role:"reader", tier:"free", coins:0, adultVerifiedAt:"2026-01-01T00:00:00Z" });
    });
    const adult = env.authenticatedContext("verified-adult").firestore();
    await assertSucceeds(setDoc(doc(adult,"creatorFeed","rated-explicit"), { ...ratedBase, uid:"verified-adult", maturity:"explicit", maturityReview:"pending" }));
    await assertFails(updateDoc(doc(adult,"creatorFeed","rated-explicit"), { maturityReview:"approved" }), "authors can't approve their own post");
    await assertFails(updateDoc(doc(reader,"creatorFeed","rated-mature"), { maturity:"general", maturityReview:deleteField() }), "only moderators lower a rating");
    await assertFails(updateDoc(doc(reader,"creatorFeed","rated-mature"), { maturityLockedAt:null }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","rated-mature"), { moderationNote:"nothing to see" }));
    await assertSucceeds(updateDoc(doc(reader,"creatorFeed","reader-standard"), { maturity:"mature", maturityReview:"pending" }), "raising a rating is fine");
    await assertFails(updateDoc(doc(reader,"creatorFeed","reader-standard"), { maturity:"explicit", maturityReview:"pending" }), "explicit still needs ID");
    await assertSucceeds(updateDoc(doc(reader,"creatorFeed","rated-mature"), { content:"edited caption" }), "ordinary edits still work");
    // Paid series parts (docs/paid-episodes.md): only the server prices a part or holds its video.
    await assertFails(setDoc(doc(reader,"creatorFeed","paid-forged"), { ...ratedBase, uid:"reader", paidMedia:true, paidCoins:5 }), "a post can't be created paid");
    await assertFails(updateDoc(doc(reader,"creatorFeed","rated-mature"), { paidCoins:10 }), "authors can't change a price");
    await assertFails(updateDoc(doc(reader,"creatorFeed","rated-mature"), { paidMedia:true }));
    await assertFails(getDoc(doc(reader,"creatorFeedPaid","rated-mature")), "a paid part's video link is server-only");
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),"creatorFeedPaid","rated-mature")));
    await assertSucceeds(updateDoc(doc(admin,"creatorFeed","rated-mature"), { maturity:"general", maturityReview:"approved" }), "admins can re-rate");

    // Oba includes Platinum: an active Oba member gets Platinum perks even with isPlatinum off;
    // a lapsed Oba does not.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","oba-member"), {
        isPlatinum:false,obaUntil:"9999-12-31T23:59:59.999Z",isBanned:false,coins:0,role:"reader",tier:"free"
      });
      await setDoc(doc(ctx.firestore(),"users","oba-lapsed"), {
        isPlatinum:false,obaUntil:"2020-01-01T00:00:00.000Z",isBanned:false,coins:0,role:"reader",tier:"free"
      });
      await setDoc(doc(ctx.firestore(),"users","oba-soon"), {
        isPlatinum:false,obaUntil:new Date(Date.now()+3600_000).toISOString(),isBanned:false,coins:0,role:"reader",tier:"free"
      });
    });
    await assertSucceeds(setDoc(doc(env.authenticatedContext("oba-member").firestore(),"creatorFeed","oba-4k"), {
      uid:"oba-member",forYouEligible:true,boostLevel:0,boostExpiresAt:null,videoResolution:"4k"
    }));
    await assertSucceeds(setDoc(doc(env.authenticatedContext("oba-soon").firestore(),"creatorFeed","oba-soon-4k"), {
      uid:"oba-soon",forYouEligible:true,boostLevel:0,boostExpiresAt:null,imageResolution:"4k"
    }));
    await assertFails(setDoc(doc(env.authenticatedContext("oba-lapsed").firestore(),"creatorFeed","oba-lapsed-4k"), {
      uid:"oba-lapsed",forYouEligible:true,boostLevel:0,boostExpiresAt:null,videoResolution:"4k"
    }));

    // A referral-roulette pass (platinumPassUntil) turns Platinum perks on until it ends.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","pass-holder"), {
        isPlatinum:false,platinumPassUntil:new Date(Date.now()+3600_000).toISOString(),isBanned:false,coins:0,role:"reader",tier:"free"
      });
      await setDoc(doc(ctx.firestore(),"users","pass-lapsed"), {
        isPlatinum:false,platinumPassUntil:"2020-01-01T00:00:00.000Z",isBanned:false,coins:0,role:"reader",tier:"free"
      });
    });
    await assertSucceeds(setDoc(doc(env.authenticatedContext("pass-holder").firestore(),"creatorFeed","pass-4k"), {
      uid:"pass-holder",forYouEligible:true,boostLevel:0,boostExpiresAt:null,videoResolution:"4k"
    }));
    await assertFails(setDoc(doc(env.authenticatedContext("pass-lapsed").firestore(),"creatorFeed","pass-lapsed-4k"), {
      uid:"pass-lapsed",forYouEligible:true,boostLevel:0,boostExpiresAt:null,videoResolution:"4k"
    }));
    // ...and only the server grants one: no browser, admins included, and not at signup.
    await assertFails(updateDoc(doc(env.authenticatedContext("pass-lapsed").firestore(),"users","pass-lapsed"), { platinumPassUntil:"2999-01-01T00:00:00.000Z" }));
    await assertFails(updateDoc(doc(admin,"users","reader"), { platinumPassUntil:"2999-01-01T00:00:00.000Z" }));
    await assertFails(setDoc(doc(env.authenticatedContext("fresh-pass").firestore(),"users","fresh-pass"), {
      uid:"fresh-pass", role:"reader", tier:"free", coins:0, platinumPassUntil:"2999-01-01T00:00:00.000Z",
    }));
    await assertFails(getDoc(doc(env.authenticatedContext("pass-holder").firestore(),"referralSpins","pass-holder")));
    await assertFails(setDoc(doc(env.authenticatedContext("pass-holder").firestore(),"referralSpins","x"), { referrerUid:"pass-holder", status:"ready" }));

    // Feed ranking inputs can't be forged (lib/server/feedRanker.ts reads them).
    const base = { forYouEligible:true, boostLevel:0, boostExpiresAt:null, likes:[], commentCount:0, viewCount:0, watchTime:0, forYouScore:0 };
    await assertFails(setDoc(doc(reader,"creatorFeed","fake-founder"), { ...base, uid:"reader", isFounder:true }));
    await assertFails(setDoc(doc(reader,"creatorFeed","fake-verified"), { ...base, uid:"reader", isVerified:true, verifiedType:"creator" }));
    await assertFails(setDoc(doc(reader,"creatorFeed","fake-views"), { ...base, uid:"reader", viewCount:5000 }));
    await assertFails(setDoc(doc(reader,"creatorFeed","fake-score"), { ...base, uid:"reader", forYouScore:9999 }));
    await assertFails(setDoc(doc(reader,"creatorFeed","fake-likes"), { ...base, uid:"reader", likes:["a","b","c"] }));
    await assertSucceeds(setDoc(doc(creator,"creatorFeed","real-badges"), { ...base, uid:"creator", isVerified:true, verifiedType:"creator", isAdmin:false, isFounder:false }));
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","honest"), { ...base, uid:"reader", isVerified:false, isFounder:false }));

    // Nobody — author included — can write counters, the score, badges or boosts.
    for (const ctx of [reader, creator]) {
      await assertFails(updateDoc(doc(ctx,"creatorFeed","honest"), { viewCount: 9999 }));
      await assertFails(updateDoc(doc(ctx,"creatorFeed","honest"), { shareCount: 50 }));
      await assertFails(updateDoc(doc(ctx,"creatorFeed","honest"), { watchTime: 100000 }));
      await assertFails(updateDoc(doc(ctx,"creatorFeed","honest"), { forYouScore: 9999 }));
      await assertFails(updateDoc(doc(ctx,"creatorFeed","honest"), { isFounder: true }));
      await assertFails(updateDoc(doc(ctx,"creatorFeed","honest"), { boostLevel: 3, boostExpiresAt: "2099-01-01T00:00:00.000Z" }));
    }
    await assertFails(updateDoc(doc(creator,"creatorFeed","real-badges"), { boostLevel: 0, boostExpiresAt: null, uid: "creator", createdAt: "x" }));

    // Likes: only your own, one at a time.
    await assertSucceeds(updateDoc(doc(creator,"creatorFeed","honest"), { likes: arrayUnion("creator") }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","honest"), { likes: arrayRemove("creator") }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","honest"), { likes: ["creator","reader","bot1","bot2"] }));
    await assertSucceeds(updateDoc(doc(reader,"creatorFeed","honest"), { likes: arrayUnion("reader") }));
    await assertSucceeds(updateDoc(doc(reader,"creatorFeed","honest"), { likes: arrayRemove("reader") }));

    // Comment and bookmark counts move by one, never below zero; the author can't touch them directly.
    await assertSucceeds(updateDoc(doc(creator,"creatorFeed","honest"), { commentCount: increment(1) }));
    await assertFails(updateDoc(doc(creator,"creatorFeed","honest"), { commentCount: increment(5) }));
    await assertSucceeds(updateDoc(doc(creator,"creatorFeed","honest"), { commentCount: increment(-1) }));
    await assertFails(updateDoc(doc(creator,"creatorFeed","honest"), { commentCount: increment(-1) }));
    await assertSucceeds(updateDoc(doc(creator,"creatorFeed","honest"), { bookmarkCount: increment(1) }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","honest"), { bookmarkCount: 40 }));

    // The author can still edit their own post, and an admin can moderate it.
    await assertSucceeds(updateDoc(doc(reader,"creatorFeed","honest"), { content: "Edited" }));
    await assertFails(updateDoc(doc(creator,"creatorFeed","honest"), { content: "Not yours" }));
    await assertSucceeds(updateDoc(doc(admin,"creatorFeed","honest"), { boostLevel: 0, boostExpiresAt: null }));

    // Sounds: usage only ever moves up by one, so trending can't be bought; favourites are private.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"sounds","s1"), { uploadedBy:"creator", title:"Beat", titleLower:"beat", usageCount: 3, duration: null, isPublic: true });
    });
    await assertSucceeds(updateDoc(doc(reader,"sounds","s1"), { usageCount: increment(1) }));
    await assertFails(updateDoc(doc(reader,"sounds","s1"), { usageCount: 10000 }));
    await assertFails(updateDoc(doc(creator,"sounds","s1"), { usageCount: 10000 }));
    await assertSucceeds(updateDoc(doc(creator,"sounds","s1"), { title: "Beat v2", titleLower: "beat v2" }));
    await assertFails(setDoc(doc(creator,"sounds","s2"), { uploadedBy:"creator", title:"Fake hit", usageCount: 5000 }));
    await assertSucceeds(setDoc(doc(creator,"sounds","s3"), { uploadedBy:"creator", title:"New", usageCount: 0 }));
    // Song identity is the server's: nobody can label their upload as a hit song, rename a
    // recognised song, delete one everybody uses, or read/write fingerprints and search logs.
    await assertFails(setDoc(doc(creator,"sounds","s4"), { uploadedBy:"creator", title:"Calm Waters", usageCount: 0, isSong: true, spotifyTrackId: "4uLU6hMCjMI75M1A2tKUQC" }));
    await assertFails(setDoc(doc(creator,"sounds","s5"), { uploadedBy:"creator", title:"x", usageCount: 0, recognition: { status: "matched" } }));
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"sounds","song1"), { uploadedBy:"creator", title:"Calm Waters", titleLower:"calm waters", artist:"Ayo Star", isSong: true, spotifyTrackId:"4uLU6hMCjMI75M1A2tKUQC", usageCount: 4, duration: null, isPublic: true });
    });
    await assertFails(updateDoc(doc(creator,"sounds","song1"), { title: "My song now", titleLower: "my song now" }));
    await assertFails(updateDoc(doc(creator,"sounds","song1"), { artist: "Me" }));
    await assertSucceeds(updateDoc(doc(reader,"sounds","song1"), { usageCount: increment(1) }));
    await assertFails(deleteDoc(doc(creator,"sounds","song1")));
    await assertSucceeds(deleteDoc(doc(admin,"sounds","song1")));
    for (const c of ["soundPrints","soundPrintIndex","songSounds","searchQueries","searchQueryUsers"]) {
      await assertFails(getDoc(doc(reader,c,"x")));
      await assertFails(setDoc(doc(reader,c,"x"), { soundId: "s1" }));
    }
    // Search: tokens are capped; "Others searched for" is written only by the server.
    await assertFails(updateDoc(doc(reader,"creatorFeed","honest"), { searchedFor: { "free money": 999 } }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","honest"), { searchTokens: Array.from({ length: 201 }, (_, i) => "t" + i) }));
    await assertSucceeds(updateDoc(doc(reader,"creatorFeed","honest"), { searchTokens: ["edited", "ed"] }));

    await assertSucceeds(setDoc(doc(reader,"users","reader","favoriteSounds","s1"), { addedAt: "2026-11-30T00:00:00Z" }));
    await assertFails(getDoc(doc(creator,"users","reader","favoriteSounds","s1")));
    await assertFails(setDoc(doc(creator,"users","reader","favoriteSounds","s1"), { addedAt: "x" }));
    await assertSucceeds(deleteDoc(doc(reader,"users","reader","favoriteSounds","s1")));

    // Feed comments: voice notes/stickers only from Cloudinary, GIFs only from Tenor; media can't be swapped later.
    const cmt = (id) => doc(reader,"creatorFeed","honest","comments",id);
    const who = { uid:"reader", displayName:"Reader", likes:[], parentId:null };
    await assertSucceeds(setDoc(cmt("voice"), { ...who, text:"", media:{ kind:"voice", url:"https://res.cloudinary.com/demo/video/upload/v1/a.webm", seconds:12, waveform:[0.1,0.5] } }));
    await assertSucceeds(setDoc(cmt("gif"), { ...who, text:"lol", media:{ kind:"gif", url:"https://media.tenor.com/abc/tenor.gif", width:200, height:150 } }));
    await assertSucceeds(setDoc(cmt("sticker"), { ...who, text:"", media:{ kind:"sticker", url:"https://res.cloudinary.com/demo/image/upload/s.webp" } }));
    await assertFails(setDoc(cmt("evil"), { ...who, text:"", media:{ kind:"gif", url:"https://evil.example/track.gif" } }));
    await assertFails(setDoc(cmt("evil2"), { ...who, text:"", media:{ kind:"voice", url:"https://media.tenor.com/x.gif" } }));
    await assertFails(setDoc(cmt("long"), { ...who, text:"x".repeat(501) }));
    await assertFails(setDoc(cmt("empty"), { ...who, text:"" }));
    await assertFails(setDoc(cmt("toolong"), { ...who, text:"", media:{ kind:"voice", url:"https://res.cloudinary.com/demo/a.webm", seconds:9999 } }));
    await assertFails(updateDoc(cmt("gif"), { media:{ kind:"gif", url:"https://media.tenor.com/other.gif" } }));
    await assertSucceeds(updateDoc(cmt("gif"), { text:"edited" }));

    // Reposts: public to read, written only by the server; clients can't move a post's repost count.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","creator","reposts","honest"), { uid:"creator", postId:"honest", createdAt:"2026-11-30T00:00:00Z" });
    });
    await assertSucceeds(getDoc(doc(anon,"users","creator","reposts","honest")));
    await assertFails(setDoc(doc(creator,"users","creator","reposts","fake"), { uid:"creator", postId:"fake" }));
    await assertFails(deleteDoc(doc(creator,"users","creator","reposts","honest")));
    await assertFails(updateDoc(doc(creator,"creatorFeed","honest"), { repostCount: increment(1) }));
    await assertFails(setDoc(doc(reader,"creatorFeed","fake-reposts"), { ...base, uid:"reader", repostCount: 500 }));
    await assertFails(setDoc(doc(creator,"creatorFeed","honest","reposts","creator"), { uid:"creator" }));

    // Duet/Stitch links must point at a real post by the named creator, and can't be changed later.
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","duet-ok"), { ...base, uid:"reader", remixOf:{ type:"duet", postId:"real-badges", uid:"creator", handle:"c" } }));
    await assertFails(setDoc(doc(reader,"creatorFeed","duet-ghost"), { ...base, uid:"reader", remixOf:{ type:"duet", postId:"no-such-post", uid:"creator" } }));
    await assertFails(setDoc(doc(reader,"creatorFeed","duet-wrong-owner"), { ...base, uid:"reader", remixOf:{ type:"stitch", postId:"real-badges", uid:"admin" } }));
    await assertFails(setDoc(doc(reader,"creatorFeed","duet-bad-type"), { ...base, uid:"reader", remixOf:{ type:"steal", postId:"real-badges", uid:"creator" } }));
    await assertFails(updateDoc(doc(reader,"creatorFeed","duet-ok"), { remixOf:{ type:"stitch", postId:"honest", uid:"reader" } }));

    // Duet/Stitch respects the author's setting (unset follows "Prevent downloads"); your own videos always.
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db,"users","no-remix"), { creatorSettings:{ allowRemix:false } });
      await setDoc(doc(db,"users","no-downloads"), { disableDownloads:true });
      await setDoc(doc(db,"users","downloads-off-but-remix-on"), { disableDownloads:true, creatorSettings:{ allowRemix:true } });
      for (const uid of ["no-remix","no-downloads","downloads-off-but-remix-on"]) await setDoc(doc(db,"creatorFeed",`vid-${uid}`), { uid, likes:[] });
    });
    await assertFails(setDoc(doc(reader,"creatorFeed","remix-1"), { ...base, uid:"reader", remixOf:{ type:"duet", postId:"vid-no-remix", uid:"no-remix" } }));
    await assertFails(setDoc(doc(reader,"creatorFeed","remix-2"), { ...base, uid:"reader", remixOf:{ type:"stitch", postId:"vid-no-downloads", uid:"no-downloads" } }));
    await assertSucceeds(setDoc(doc(reader,"creatorFeed","remix-3"), { ...base, uid:"reader", remixOf:{ type:"duet", postId:"vid-downloads-off-but-remix-on", uid:"downloads-off-but-remix-on" } }));
    const noRemix = env.authenticatedContext("no-remix").firestore();
    await assertSucceeds(setDoc(doc(noRemix,"creatorFeed","remix-own"), { ...base, uid:"no-remix", remixOf:{ type:"stitch", postId:"vid-no-remix", uid:"no-remix" } }));

    // Only the post's author can pin a comment.
    await assertSucceeds(updateDoc(doc(reader,"creatorFeed","honest"), { pinnedCommentId: "gif" }));
    await assertFails(updateDoc(doc(creator,"creatorFeed","honest"), { pinnedCommentId: "voice" }));

    // Per-viewer engagement records are server-only.
    await assertFails(setDoc(doc(reader,"creatorFeed","honest","engagement","reader"), { viewed: true }));
    await assertFails(getDoc(doc(reader,"creatorFeed","honest","engagement","reader")));

    await assertFails(updateDoc(doc(reader,"users","reader"), { coins: 99999 }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { paidCoins: 99999 }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { bonusCoins: 99999 }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { pricedPaidCoins: 99999 }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { paidCoinCostBasisNGN: 99999 }));
    await assertFails(getDoc(doc(refundHeld,"coinWalletControls","refund-held")));
    await assertFails(updateDoc(doc(refundHeld,"coinWalletControls","refund-held"), { coinRefundHold: false }));
    await assertFails(updateDoc(doc(refundHeld,"coinWalletControls","refund-held"), { coinRefundHoldCount: 0 }));
    await assertFails(updateDoc(doc(refundHeld,"coinWalletControls","refund-held"), { coinRefundReviewRequired: false }));
    await assertFails(setDoc(doc(refundHeld,"coinWalletControls","forged"), { coinRefundHold: false }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { referralCount: 99 }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { referralCoins: 999 }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { referralCode: "FORGED" }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { referredBy: "creator" }));
    // Oba is bought, never granted from a client, admins included; flair is server-written.
    await assertFails(updateDoc(doc(reader,"users","reader"), { obaUntil: "2999-01-01T00:00:00.000Z" }));
    await assertFails(updateDoc(doc(admin,"users","reader"), { obaUntil: "2999-01-01T00:00:00.000Z" }));
    await assertFails(setDoc(doc(reader,"flair","reader"), { uid: "reader", until: "2999-01-01T00:00:00.000Z", name: "gold" }));
    await assertSucceeds(getDoc(doc(anon,"flair","someone")));
    // Announcements go through the server route; live banners are public to read.
    await assertFails(setDoc(doc(admin,"announcements","a1"), { title: "x" }));
    await assertFails(setDoc(doc(admin,"liveAnnouncements","a1"), { title: "x", banner: true }));
    await assertSucceeds(getDoc(doc(anon,"liveAnnouncements","a1")));
    await assertFails(updateDoc(doc(reader,"users","reader"), { referralStats: { referred: ["fake"], totalCoins: 30 } }));
    await assertFails(setDoc(doc(reader,"referralClaims","reader"), {
      referrerUid: "reader", amount: 10,
    }));
    await assertFails(setDoc(doc(reader,"referralCodes","MYCODE"), { uid: "reader" }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { isAdmin: true }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { isFounder: true }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { lastRouletteSpin: "2099-01-01" }));
    await assertFails(setDoc(doc(reader,"users","reader","unlocked","paid"), { unlockedVia:"coins" }));
    await assertFails(setDoc(doc(reader,"users","reader","transactions","fake"), {
      category: "chapter_unlock", serverVerified: true, amount: 500,
    }));
    await assertFails(updateDoc(doc(reader,"publishedSeries","work"), { authorId: "reader" }));
    await assertFails(updateDoc(doc(creator,"publishedSeries","work"), { isClassic: true }));
    await assertFails(getDoc(doc(reader,"profileVisits","reader","visitors","creator")));
    await assertFails(setDoc(doc(creator,"profileVisits","reader","visitors","creator"), {
      visitorUid: "creator", visitedAt: new Date(), isAnonymous: false,
    }));
    await assertFails(setDoc(doc(reader,"users","reader","chapterReceipts","work_paid"), {
      workId: "work", chapterId: "paid", month: "2026-10",
    }));
    await assertFails(setDoc(doc(reader,"ownershipTransfers","fake"), {
      workId:"work",fromUid:"reader",toUid:"admin",status:"pending",
    }));
    await assertFails(updateDoc(doc(creator,"creatorWorks","work"), { earnings: 999999 }));
    await assertFails(updateDoc(doc(creator,"creatorWorks","work"), { views: 999999 }));
    await assertFails(setDoc(doc(creator,"creatorWorks","inflated"), {
      creatorId:"creator",status:"pending",earnings:100000,views:0
    }));
    await assertFails(setDoc(doc(creator,"creatorWorks","fake-published"), { creatorId:"creator",status:"published",views:0,earnings:0 }));
    await assertFails(setDoc(doc(creator,"creatorWorks","fake-featured"), { creatorId:"creator",status:"pending",isFeatured:true,views:0,earnings:0 }));
    await assertSucceeds(setDoc(doc(creator,"creatorWorks","legit"), {
      creatorId:"creator",status:"pending",earnings:0,views:0
    }));
    await assertFails(updateDoc(doc(reader,"conversations","group"), { adminUids:["creator","reader"] }));
    await assertFails(updateDoc(doc(reader,"conversations","group"), { participants:["reader"] }));
    await assertFails(updateDoc(doc(reader,"conversations","group"), { name:"Pwned" }));
    await assertSucceeds(updateDoc(doc(creator,"conversations","group"), { name:"New group name" }));
    await assertSucceeds(updateDoc(doc(reader,"conversations","group"), { lastMessage:"A legitimate chat preview" }));
    await assertFails(setDoc(doc(admin,"conversations","private","messages","spoof"), {
      senderId:"system",isSystem:true,text:"Pretend system"
    }));
    await assertSucceeds(setDoc(doc(reader,"conversations","private","messages","legit"), {
      senderId:"reader",text:"Hello"
    }));
    // DM Privacy 2.0: new view-once photo/video must use authenticated
    // private assets, and clients must never write server-only receipts
    // or reset view counters after the Firebase Admin API spends a view.
    const privatePhoto = {
      senderId: "creator", text: "", mediaType: "image",
      viewSettings: { mode: "view_once", viewCount: 0, viewedBy: [] },
      privateMedia: [{ publicId: "secure-dms/private/" + require("node:crypto").createHash("sha256").update("creator").digest("hex").slice(0, 32) + "/0123456789abcdef0123456789abcdef", resourceType: "image", format: "jpg" }],
    };
    await assertFails(setDoc(doc(creator,"conversations","private","messages","leaked-once"), {
      senderId: "creator", text: "", mediaType: "image",
      viewSettings: privatePhoto.viewSettings, mediaUrl: "https://example.com/leak.jpg",
    }));
    await assertFails(setDoc(doc(creator,"conversations","private","messages","leaked-multi"), {
      ...privatePhoto, mediaUrls: ["https://example.com/leak.jpg"],
    }));
    await assertSucceeds(setDoc(doc(creator,"conversations","private","messages","private-once"), privatePhoto));
    await assertSucceeds(getDoc(doc(reader,"conversations","private","messages","private-once")));
    await assertFails(getDoc(doc(reader,"conversations","private","messages","private-once","privateViewReceipts","reader")));
    await assertFails(setDoc(doc(reader,"conversations","private","messages","private-once","privateViewReceipts","reader"), {
      viewerUid: "reader", viewedAt: new Date().toISOString()
    }));
    await assertFails(updateDoc(doc(reader,"conversations","private","messages","private-once"), {
      "viewSettings.viewCount": 1,
    }));
    // View-once text: the words live server-side, so the message must never carry them,
    // nobody can edit words in later, and recipients can't reset the view counter.
    const privateNote = { senderId: "creator", text: "", privateText: true, viewSettings: { mode: "multi_view", maxViews: 2, viewCount: 0 } };
    await assertFails(setDoc(doc(creator,"conversations","private","messages","note-leak"), { ...privateNote, text: "the secret" }));
    await assertFails(setDoc(doc(creator,"conversations","private","messages","note-media"), { ...privateNote, mediaType: "image", mediaUrl: "https://example.com/x.jpg" }));
    await assertFails(setDoc(doc(creator,"conversations","private","messages","note-rule"), { ...privateNote, viewSettings: { mode: "unlimited" } }));
    await assertSucceeds(setDoc(doc(creator,"conversations","private","messages","note"), privateNote));
    await assertFails(updateDoc(doc(creator,"conversations","private","messages","note"), { text: "edited in later", isEdited: true, editedAt: "now" }));
    await assertFails(updateDoc(doc(reader,"conversations","private","messages","note"), { "viewSettings.viewCount": 1, "viewSettings.maxViews": 10 }));
    await assertFails(getDoc(doc(reader,"privateTexts","private__note")));
    await assertFails(getDoc(doc(creator,"privateTexts","private__note")));
    await assertFails(getDoc(doc(creator,"scheduledMessages","any")));
    await assertFails(setDoc(doc(creator,"scheduledMessages","forged"), { senderId: "creator", conversationId: "private", text: "hi", sendAt: "2027-01-01T00:00:00.000Z", status: "pending" }));
    await assertFails(updateDoc(doc(reader,"creatorWorks","work"), { creatorId: "reader" }));
    await assertFails(updateDoc(doc(creator,"creatorWorks","work"), { status: "published", creatorId: "reader" }));
    await assertFails(setDoc(doc(reader,"users","reader","stickerPacks","paid"), { addedAt: "today" }));
    await assertSucceeds(setDoc(doc(reader,"users","reader","stickerPacks","free"), { addedAt: "today" }));

    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","reader","unlocked","creator:work:paid"), { unlockedVia: "coins" });
    });
    await assertSucceeds(getDoc(doc(reader,"series","work","chapters","paid")));
    await assertSucceeds(updateDoc(doc(admin,"users","reader"), { isVerified: true, verifiedType: "creator" }));
    // Creator demotion is authoritative even against direct SDK writes.
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db, "users", "revoked"), { isCreator: false, isPublisher: false, creatorAccessRevoked: true, creatorAccessReason: "Review required", role: "reader", isVerified: false, verifiedType: null, coins: 0 });
      await setDoc(doc(db, "creatorWorks", "revoked-work"), { creatorId: "revoked", status: "published", title: "Preserved work" });
      await setDoc(doc(db, "publishedSeries", "revoked-work"), { authorId: "revoked", source: "creator" });
      await setDoc(doc(db, "verificationApplications", "revoked"), { uid: "revoked", status: "rejected" });
    });

    for (const client of [revoked, admin]) {
      await assertFails(updateDoc(doc(client, "users", "revoked"), { creatorAccessRevoked: false }));
      await assertFails(updateDoc(doc(client, "users", "revoked"), { isCreator: true, role: "creator" }));
      await assertFails(updateDoc(doc(client, "users", "revoked"), { isVerified: true, verifiedType: "creator" }));
    }
    await assertFails(setDoc(doc(revoked, "creatorWorks", "revoked-new"), { creatorId: "revoked", status: "pending", earnings: 0, views: 0 }));
    await assertFails(updateDoc(doc(revoked, "creatorWorks", "revoked-work"), { title: "Bypass demotion" }));
    await assertFails(setDoc(doc(revoked, "series", "revoked-work", "chapters", "new"), { title: "New chapter", chapterNumber: 1, coinPrice: 0 }));
    await assertFails(setDoc(doc(revoked, "series", "revoked-work", "draftChapters", "new"), { title: "New draft", chapterNumber: 1, coinPrice: 0 }));
    await assertSucceeds(getDoc(doc(revoked, "creatorWorks", "revoked-work")));
    await assertSucceeds(updateDoc(doc(revoked, "users", "revoked"), { bio: "Still an ordinary reader with an editable profile" }));
    await assertFails(setDoc(doc(reader, "verificationApplications", "reader"), { uid: "reader", status: "approved" }));
    await assertFails(updateDoc(doc(admin, "verificationApplications", "revoked"), { status: "approved" }));
    await assertFails(setDoc(doc(admin, "accountTypeAudit", "forged"), { targetUid: "revoked" }));
    // ---- Creator ledger and payouts: server-written only; creators see only their own. ----
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db,"users","accountant"), { isAdmin: true, adminType: "accountant" });
      await setDoc(doc(db,"users","reader","transactions","verified"), { userId:"reader", category:"chapter_unlock", serverVerified:true, amount:-10, createdAt:"2026-11-01T00:00:00Z" });
      await setDoc(doc(db,"creatorBalances","creator"), { uid:"creator", availableKobo: 3062, reservedKobo: 0, lifetimeEarnedKobo: 3062, lifetimePaidOutKobo: 0 });
      await setDoc(doc(db,"creatorBalances","creator","ledgerEntries","unlock_1"), { uid:"creator", type:"chapter_unlock", amountKobo:3062, period:"2026-11", createdAt:"2026-11-01T00:00:00Z" });
      await setDoc(doc(db,"payoutRuns","run_1"), { status:"pending_approval", preparedBy:"accountant", lines:[], totalKobo:0, preparedAt:"2026-11-01T00:00:00Z" });
      await setDoc(doc(db,"payouts","2026-10"), { status:"draft", createdBy:"accountant", creators:[] });
      await setDoc(doc(db,"platinumReadReceipts","r1"), { period:"2026-11", readerUid:"reader", creatorUid:"creator" });
    });
    const accountant = env.authenticatedContext("accountant").firestore();
    // The coin ledger is append-only — not even a Super Admin or sub-admin may rewrite a row.
    await assertFails(updateDoc(doc(admin,"users","reader","transactions","verified"), { amount: -1000 }));
    await assertFails(updateDoc(doc(subAdmin,"users","reader","transactions","verified"), { serverVerified: false }));
    await assertFails(setDoc(doc(reader,"users","reader","transactions","forged-earning"), { category:"streak", serverVerified:false, creatorEarningKobo: 99999 }));
    await assertSucceeds(setDoc(doc(reader,"users","reader","transactions","streak"), { category:"streak", serverVerified:false, amount: 5 }));
    // Balances and entries: owner + finance can read; nobody can write.
    await assertSucceeds(getDoc(doc(creator,"creatorBalances","creator")));
    await assertSucceeds(getDocs(collection(creator,"creatorBalances","creator","ledgerEntries")));
    await assertSucceeds(getDoc(doc(accountant,"creatorBalances","creator")));
    await assertFails(getDoc(doc(reader,"creatorBalances","creator")));
    await assertFails(getDoc(doc(subAdmin,"creatorBalances","creator")));
    await assertFails(setDoc(doc(creator,"creatorBalances","creator"), { availableKobo: 99999999 }));
    await assertFails(setDoc(doc(creator,"creatorBalances","creator","ledgerEntries","forged"), { type:"adjustment", amountKobo: 99999999 }));
    await assertFails(setDoc(doc(admin,"creatorBalances","creator","ledgerEntries","forged"), { type:"adjustment", amountKobo: 99999999 }));
    // Payout runs are built server-side; the old client-written run documents are frozen.
    await assertSucceeds(getDoc(doc(accountant,"payoutRuns","run_1")));
    await assertFails(getDoc(doc(creator,"payoutRuns","run_1")));
    await assertFails(updateDoc(doc(accountant,"payoutRuns","run_1"), { totalKobo: 1 }));
    await assertFails(setDoc(doc(accountant,"payoutRuns","run_new"), { status:"pending_approval", preparedBy:"accountant", lines:[] }));
    await assertFails(updateDoc(doc(accountant,"payouts","2026-10"), { status:"pending_approval", creators:[{ uid:"accountant", finalPayoutNGN: 1e6 }] }));
    await assertFails(setDoc(doc(accountant,"payouts","2026-12"), { status:"draft", createdBy:"accountant", creators:[] }));
    await assertFails(setDoc(doc(admin,"earnings","2026-10_creator"), { creatorId:"creator", payoutStatus:"paid", amount: 1 }));
    await assertFails(setDoc(doc(accountant,"creatorAdRevenue","2026-11_creator"), { uid:"creator", grossNGN: 1e6 }));
    await assertFails(setDoc(doc(accountant,"ledgerAdjustments","x"), { uid:"creator", amountKobo: 1, status:"approved" }));
    // Platinum pool inputs cannot be forged by readers (the old pool read browser-written history).
    await assertFails(setDoc(doc(reader,"platinumReadReceipts","forged"), { period:"2026-11", readerUid:"reader", creatorUid:"creator", serverVerified:true }));
    await assertFails(setDoc(doc(reader,"platinumRevenue","forged"), { uid:"reader", period:"2026-11", amountKobo: 1e9 }));
    await assertFails(getDoc(doc(creator,"platinumReadReceipts","r1")));
    await assertSucceeds(getDoc(doc(accountant,"platinumReadReceipts","r1")));

    // ---- Reading history is private to its owner (admins may read for aggregate stats). ----
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"users","reader","history","h1"), { mangaId:"mature", title:"Private", coverURL:"", chapterLabel:"1", readAt:"2026-11-01T00:00:00Z" });
    });
    await assertSucceeds(getDoc(doc(reader,"users","reader","history","h1")));
    await assertFails(getDoc(doc(creator,"users","reader","history","h1")));
    await assertFails(getDocs(collection(creator,"users","reader","history")));
    await assertSucceeds(getDoc(doc(admin,"users","reader","history","h1")));
    await assertSucceeds(setDoc(doc(reader,"users","reader","history","h2"), { mangaId:"work", title:"Demo", coverURL:"", chapterLabel:"Ch 1", readAt:"2026-11-02T00:00:00Z" }));
    await assertFails(setDoc(doc(reader,"users","reader","history","h3"), { mangaId:"work", readAt:"2026-11-02T00:00:00Z", isPlatinumAtRead:true }));
    await assertFails(setDoc(doc(creator,"users","reader","history","h4"), { mangaId:"work", readAt:"2026-11-02T00:00:00Z" }));
    await assertSucceeds(updateDoc(doc(reader,"users","reader","history","h2"), { readingTimeMinutes: 12 }));
    await assertFails(updateDoc(doc(reader,"users","reader","history","h2"), { mangaId: "someone-elses-work" }));

    // ---- Public counters, ratings and Listen Along can only change the way the app changes them. ----
    await env.withSecurityRulesDisabled(async ctx => {
      const db = ctx.firestore();
      await setDoc(doc(db,"series","work"), { averageRating: 4, ratingCount: 1 });
      await setDoc(doc(db,"series","work","ratings","creator"), { userId:"creator", rating: 4, review:"", helpfulBy: [], helpfulCount: 0 });
      await setDoc(doc(db,"publishedSeries","work"), { authorId:"creator", isClassic:false, source:"creator", chapterCount:6, totalReads: 10, averageRating: 4, ratingCount: 1 });
      await setDoc(doc(db,"mangaStats","imported"), { totalReads: 99, engagementTier: "low" });
      await setDoc(doc(db,"analytics","work","chapters","paid"), { unlockCount: 3 });
      await setDoc(doc(db,"tags","naija"), { tag:"naija", postCount: 4, followCount: 2 });
      await setDoc(doc(db,"users","creator","nowPlaying","default"), { trackName:"Song", previewUrl:"https://p.scdn.co/real.mp3" });
      await setDoc(doc(db,"listenSessions","creator"), { hostUid:"creator", listeners: [], trackName:"Song", previewUrl:"https://p.scdn.co/real.mp3" });
    });
    // Ratings: own rating only, 0.5–5 in half steps; rollup fields are server-only.
    await assertSucceeds(setDoc(doc(reader,"series","work","ratings","reader"), { userId:"reader", rating: 4.5, review:"Great" }));
    await assertFails(setDoc(doc(reader,"series","work","ratings","reader2"), { userId:"reader2", rating: 5 }));
    await assertFails(setDoc(doc(reader,"series","work","ratings","reader"), { userId:"reader", rating: 1000000 }));
    await assertFails(setDoc(doc(reader,"series","work","ratings","reader"), { userId:"reader", rating: 4.3 }));
    await assertFails(setDoc(doc(reader,"series","work"), { averageRating: 5, ratingCount: 10000 }, { merge: true }));
    await assertFails(updateDoc(doc(reader,"publishedSeries","work"), { averageRating: 5, ratingCount: 10000 }));
    // Helpful votes: only your own uid, and the count must match the list.
    await assertSucceeds(updateDoc(doc(reader,"series","work","ratings","creator"), { helpfulBy: ["reader"], helpfulCount: 1 }));
    await assertFails(updateDoc(doc(reader,"series","work","ratings","creator"), { helpfulBy: ["reader"], helpfulCount: 500 }));
    await assertFails(updateDoc(doc(reader,"series","work","ratings","creator"), { helpfulBy: ["reader","x","y"], helpfulCount: 3 }));
    await assertSucceeds(updateDoc(doc(reader,"series","work","ratings","creator"), { helpfulBy: [], helpfulCount: 0 }));
    // Read counters: exactly +1, even logged out; never an arbitrary total.
    await assertSucceeds(updateDoc(doc(anon,"publishedSeries","work"), { totalReads: increment(1) }));
    await assertFails(updateDoc(doc(anon,"publishedSeries","work"), { totalReads: 999999 }));
    await assertSucceeds(updateDoc(doc(reader,"mangaStats","imported"), { totalReads: increment(1), engagementTier: "medium", updatedAt: "x" }));
    await assertFails(updateDoc(doc(reader,"mangaStats","imported"), { totalReads: increment(1), engagementTier: "viral" }));
    await assertFails(updateDoc(doc(reader,"mangaStats","imported"), { totalReads: 50000, engagementTier: "viral" }));
    await assertSucceeds(setDoc(doc(reader,"mangaStats","new-title"), { totalReads: 1, engagementTier: "low", updatedAt: "x" }));
    await assertSucceeds(setDoc(doc(reader,"analytics","work","chapters","paid"), { unlockCount: increment(1) }, { merge: true }));
    await assertFails(setDoc(doc(reader,"analytics","work","chapters","paid"), { unlockCount: 0 }, { merge: true }));
    // Tags: posts +1; follows move only with your own followedTags doc in the same batch.
    await assertSucceeds(setDoc(doc(reader,"tags","naija"), { tag:"naija", postCount: increment(1), createdAt:"x" }, { merge: true }));
    await assertFails(setDoc(doc(reader,"tags","naija"), { tag:"naija", postCount: 100000 }, { merge: true }));
    await assertFails(setDoc(doc(reader,"tags","naija"), { tag:"naija", followCount: increment(1) }, { merge: true }));
    const follow = writeBatch(reader);
    follow.set(doc(reader,"users","reader","followedTags","naija"), { tag:"naija", followedAt:"x" });
    follow.set(doc(reader,"tags","naija"), { tag:"naija", followCount: increment(1) }, { merge: true });
    await assertSucceeds(follow.commit());
    const unfollow = writeBatch(reader);
    unfollow.delete(doc(reader,"users","reader","followedTags","naija"));
    unfollow.set(doc(reader,"tags","naija"), { tag:"naija", followCount: increment(-1) }, { merge: true });
    await assertSucceeds(unfollow.commit());
    // Listen Along: join/leave yourself only; track must be the host's real now-playing.
    await assertSucceeds(setDoc(doc(reader,"listenSessions","creator"), { hostUid:"creator", listeners: arrayUnion("reader"), previewUrl:"https://p.scdn.co/real.mp3", trackName:"Song", startedAt: serverTimestamp() }, { merge: true }));
    await assertFails(setDoc(doc(reader,"listenSessions","creator"), { hostUid:"creator", previewUrl:"https://evil.example/x.mp3", trackName:"Song" }, { merge: true }));
    await assertFails(updateDoc(doc(reader,"listenSessions","creator"), { listeners: arrayUnion("someone-else") }));
    await assertSucceeds(updateDoc(doc(reader,"listenSessions","creator"), { listeners: arrayRemove("reader") }));
    await assertFails(deleteDoc(doc(reader,"listenSessions","creator")));
    // Birthday marker: one date field only.
    await assertSucceeds(setDoc(doc(reader,"birthdayNotified","creator"), { lastNotifiedDate: "2026-11-28" }));
    await assertFails(setDoc(doc(reader,"birthdayNotified","creator"), { lastNotifiedDate: "2026-11-28", isAdmin: true }));

    // 1:1 calls: callers ring others (not blockers), only the callee answers, identities and the
    // offer are fixed, ICE restarts belong to their side, and a finished call stays finished.
    const offer = { type: "offer", sdp: "v=0" };
    const ring = (id, extra = {}) => ({ callId: id, callerUid: "reader", calleeUid: "creator", status: "ringing", kind: "video", offer, startedAt: "x", ...extra });
    await assertSucceeds(setDoc(doc(reader,"calls","c1"), ring("c1")));
    await assertFails(setDoc(doc(reader,"calls","c-self"), ring("c-self", { calleeUid: "reader" })));
    await assertFails(setDoc(doc(reader,"calls","c-impersonate"), ring("c-impersonate", { callerUid: "creator", calleeUid: "reader" })));
    await assertFails(setDoc(doc(reader,"calls","c-active"), ring("c-active", { status: "active" })));
    await assertFails(setDoc(doc(reader,"calls","c-kind"), ring("c-kind", { kind: "screen" })));
    await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(),"users","creator","blocked","refund-held"), { blockedAt: "x" }));
    await assertFails(setDoc(doc(refundHeld,"calls","c-blocked"), { ...ring("c-blocked"), callerUid: "refund-held" }));
    await assertFails(getDoc(doc(admin,"calls","c1")));
    await assertFails(updateDoc(doc(reader,"calls","c1"), { status: "active", answer: offer }));
    await assertFails(updateDoc(doc(reader,"calls","c1"), { status: "declined" }));
    await assertFails(updateDoc(doc(creator,"calls","c1"), { calleeUid: "admin" }));
    await assertFails(updateDoc(doc(creator,"calls","c1"), { offer: { type: "offer", sdp: "forged" } }));
    await assertFails(updateDoc(doc(creator,"calls","c1"), { kind: "voice" }));
    await assertSucceeds(updateDoc(doc(creator,"calls","c1"), { status: "active", answeredAt: "y", answer: { type: "answer", sdp: "v=0" } }));
    await assertFails(updateDoc(doc(creator,"calls","c1"), { restartOffer: { type: "offer", sdp: "v=0", n: 1 } }));
    await assertSucceeds(updateDoc(doc(reader,"calls","c1"), { restartOffer: { type: "offer", sdp: "v=0", n: 1 } }));
    await assertFails(updateDoc(doc(reader,"calls","c1"), { restartAnswer: { type: "answer", sdp: "v=0", n: 1 } }));
    await assertSucceeds(updateDoc(doc(creator,"calls","c1"), { restartAnswer: { type: "answer", sdp: "v=0", n: 1 } }));
    await assertFails(updateDoc(doc(creator,"calls","c1"), { status: "ringing" }));
    await assertSucceeds(updateDoc(doc(reader,"calls","c1"), { status: "ended", endedAt: "z", duration: 61 }));
    await assertFails(updateDoc(doc(creator,"calls","c1"), { status: "active" }));
    await assertSucceeds(updateDoc(doc(reader,"calls","c1"), { duration: 62, endedAt: "z2" }));
    await assertFails(updateDoc(doc(reader,"calls","c1"), { status: "ringing", duration: 1 }));
    await assertFails(updateDoc(doc(admin,"calls","c1"), { duration: 9999 }));
    await assertSucceeds(setDoc(doc(reader,"calls","c2"), ring("c2", { kind: "voice" })));
    await assertSucceeds(updateDoc(doc(creator,"calls","c2"), { status: "busy", endedAt: "z" }));
    await assertFails(updateDoc(doc(reader,"calls","c2"), { status: "ended" }));

    // Pinned chats are per viewer; pinned messages are shared (admins only in groups, max 3).
    await assertSucceeds(updateDoc(doc(reader,"conversations","private"), { pinnedBy: { reader: "2026-12-01" } }));
    await assertFails(updateDoc(doc(reader,"conversations","private"), { pinnedBy: { reader: "2026-12-01", creator: "x" } }));
    const pin = (id) => ({ messageId: id, preview: "hi", senderName: "Reader", pinnedBy: "reader", pinnedAt: "x" });
    await assertSucceeds(updateDoc(doc(reader,"conversations","private"), { pinnedMessages: [pin("a")] }));
    await assertFails(updateDoc(doc(reader,"conversations","private"), { pinnedMessages: [pin("a"), pin("b"), pin("c"), pin("d")] }));
    await assertFails(updateDoc(doc(reader,"conversations","group"), { pinnedMessages: [pin("a")] }));
    await assertSucceeds(updateDoc(doc(creator,"conversations","group"), { pinnedMessages: [pin("a")] }));
    await assertFails(updateDoc(doc(admin,"conversations","private"), { pinnedMessages: [] }));

    // Platinum credits: a member reads only their own month (even before it exists); only the server writes.
    await assertSucceeds(getDoc(doc(reader,"platinumCredits","reader_2026-12")));
    await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(),"platinumCredits","reader_2026-11"), { uid:"reader", period:"2026-11", allowance:300, used:20, paidKobo:7320 }));
    await assertSucceeds(getDoc(doc(reader,"platinumCredits","reader_2026-11")));
    await assertFails(getDoc(doc(creator,"platinumCredits","reader_2026-11")));
    await assertFails(getDoc(doc(reader,"platinumCredits","readerx_2026-11")));
    await assertFails(setDoc(doc(reader,"platinumCredits","reader_2026-12"), { uid:"reader", used:0, allowance:999999 }));
    await assertFails(updateDoc(doc(reader,"platinumCredits","reader_2026-11"), { used: 0 }));

    // ÍléOtaku Screen: Continue Watching and My List are private, owner-written, shape-checked.
    const progressDoc = { seriesId:"open-spring", episodeId:"episode-0001", episodeNumber:1, position:120, duration:600, updatedAt:Date.now(), episodes:{ "episode-0001": { p:120, d:600, at:Date.now() } } };
    await assertSucceeds(setDoc(doc(reader,"users","reader","animationProgress","open-spring"), progressDoc));
    await assertSucceeds(getDoc(doc(reader,"users","reader","animationProgress","open-spring")));
    await assertFails(getDoc(doc(creator,"users","reader","animationProgress","open-spring")));
    await assertFails(setDoc(doc(creator,"users","reader","animationProgress","open-spring"), progressDoc));
    await assertFails(setDoc(doc(reader,"users","reader","animationProgress","other"), progressDoc), "seriesId must match the doc");
    await assertFails(setDoc(doc(reader,"users","reader","animationProgress","open-spring"), { ...progressDoc, plays: 9999 }));
    await assertFails(setDoc(doc(reader,"users","reader","animationProgress","open-spring"), { ...progressDoc, position: -5 }));
    await assertSucceeds(setDoc(doc(reader,"users","reader","animationList","open-spring"), { addedAt: Date.now() }));
    await assertFails(setDoc(doc(reader,"users","reader","animationList","open-spring"), { addedAt: Date.now(), note: "x" }));
    await assertFails(getDoc(doc(creator,"users","reader","animationList","open-spring")));
    await assertSucceeds(deleteDoc(doc(reader,"users","reader","animationList","open-spring")));
    // The catalogue itself is server-only.
    await assertFails(setDoc(doc(reader,"animationSeries","fake"), { title:"x", status:"approved" }));
    await assertFails(updateDoc(doc(reader,"animationSeries","open-spring"), { plays: 1e9 }));

    // Flair packs (lib/packs.ts): owning, selling and pricing are all server-side.
    await env.withSecurityRulesDisabled(async ctx => {
      const f = ctx.firestore();
      await setDoc(doc(f,"users","reader","packs","christmas-2026"), { packId:"christmas-2026", edition: 3 });
      await setDoc(doc(f,"flairPacks","live1"), { creatorUid:"creator", status:"approved", priceCoins:500, name:"Live" });
      await setDoc(doc(f,"flairPacks","wait1"), { creatorUid:"creator", status:"pending", priceCoins:500, name:"Wait" });
      await setDoc(doc(f,"packStats","christmas-2026"), { sold: 3 });
    });
    await assertSucceeds(getDoc(doc(reader,"users","reader","packs","christmas-2026")));
    await assertFails(getDoc(doc(creator,"users","reader","packs","christmas-2026")));
    await assertFails(setDoc(doc(reader,"users","reader","packs","free-pack"), { packId:"free-pack" }), "no self-granted packs");
    await assertFails(setDoc(doc(admin,"users","reader","packs","free-pack"), { packId:"free-pack" }));
    await assertSucceeds(getDoc(doc(anon,"flairPacks","live1")));
    await assertSucceeds(getDocs(query(collection(anon,"flairPacks"), where("status","==","approved"))));
    await assertFails(getDoc(doc(reader,"flairPacks","wait1")), "pending packs are private");
    await assertSucceeds(getDoc(doc(creator,"flairPacks","wait1")), "the creator sees their own");
    await assertSucceeds(getDocs(query(collection(creator,"flairPacks"), where("creatorUid","==","creator"))));
    await assertSucceeds(getDoc(doc(admin,"flairPacks","wait1")));
    await assertFails(updateDoc(doc(creator,"flairPacks","live1"), { priceCoins: 9999 }), "creators can't price");
    await assertFails(updateDoc(doc(admin,"flairPacks","live1"), { priceCoins: 900 }), "price changes go through the server");
    await assertFails(setDoc(doc(creator,"flairPacks","mine"), { creatorUid:"creator", status:"approved" }));
    await assertSucceeds(getDoc(doc(anon,"packStats","christmas-2026")));
    await assertFails(setDoc(doc(reader,"packStats","christmas-2026"), { sold: 0 }));
    await assertFails(setDoc(doc(reader,"flair","reader"), { uid:"reader", packed:true, packName:{ packId:"christmas-2026", style:"lights", colors:["#fff","#000"], label:"x" } }));

    // Anti-cheat: cases and scores are server-only and admin-readable; holds can't be lifted by
    // any client, admin included, and a held account's suspension can't be lifted around them.
    await env.withSecurityRulesDisabled(async ctx => {
      await setDoc(doc(ctx.firestore(),"cheatCases","case1"), { uid:"held", status:"open" });
      await setDoc(doc(ctx.firestore(),"cheatScores","held"), { uid:"held", score:120 });
      await setDoc(doc(ctx.firestore(),"users","held"), {
        displayName:"Held", isBanned:false, coins:0, role:"reader", tier:"free",
        suspendedUntil:"2099-01-01T00:00:00.000Z", antiCheatHold:{ caseId:"case1", since:"2026-12-08T00:00:00Z", reason:"x" },
      });
    });
    const held = env.authenticatedContext("held").firestore();
    await assertSucceeds(getDoc(doc(admin,"cheatCases","case1")));
    await assertSucceeds(getDoc(doc(admin,"cheatScores","held")));
    await assertFails(getDoc(doc(held,"cheatCases","case1")));
    await assertFails(getDoc(doc(held,"cheatScores","held")));
    await assertFails(setDoc(doc(admin,"cheatCases","case1"), { status:"cleared" }), "cases close through the review route");
    await assertFails(updateDoc(doc(held,"users","held"), { antiCheatHold: null }));
    await assertFails(updateDoc(doc(admin,"users","held"), { antiCheatHold: null }), "admins clear holds through the review route");
    await assertFails(updateDoc(doc(admin,"users","held"), { suspendedUntil: null }), "no lifting the hold's suspension around it");
    await assertSucceeds(updateDoc(doc(held,"users","held"), { bio: "still me" }), "ordinary edits still work");
    await assertFails(updateDoc(doc(reader,"users","reader"), { antiCheatHold: { caseId:"fake", since:"x", reason:"x" } }));
    await assertFails(updateDoc(doc(reader,"users","reader"), { antiCheatWarnedAt: "2026-12-08T00:00:00Z" }));

    process.stdout.write("Firestore security tests passed.\n");
  } finally {
    await env.cleanup();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
