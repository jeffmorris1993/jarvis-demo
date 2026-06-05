import { tool } from "ai";
import { z } from "zod";

// Curated scripture grounding for the encouragement capability. Text is the
// World English Bible (public domain). Keeping verses in code keeps citations
// accurate instead of relying on the model to recall references correctly.

type Verse = { ref: string; text: string };

type Theme = { match: RegExp; verses: Verse[] };

const THEMES: Record<string, Theme> = {
  anxiety: {
    match: /stress|anxious|anxiety|worri|overwhelm|panic|nervous|pressure/i,
    verses: [
      {
        ref: "Philippians 4:6-7",
        text: "In nothing be anxious, but in everything, by prayer and petition with thanksgiving, let your requests be made known to God. And the peace of God, which surpasses all understanding, will guard your hearts and your thoughts in Christ Jesus.",
      },
      { ref: "1 Peter 5:7", text: "casting all your worries on him, because he cares for you." },
      {
        ref: "Matthew 6:34",
        text: "Therefore don't be anxious for tomorrow, for tomorrow will be anxious for itself. Each day's own evil is sufficient.",
      },
    ],
  },
  fear: {
    match: /afraid|fear|scared|terrified|dread|frighten/i,
    verses: [
      {
        ref: "Isaiah 41:10",
        text: "Don't be afraid, for I am with you. Don't be dismayed, for I am your God. I will strengthen you. Yes, I will help you. Yes, I will uphold you with the right hand of my righteousness.",
      },
      {
        ref: "Joshua 1:9",
        text: "Be strong and courageous. Don't be afraid. Don't be dismayed, for the LORD your God is with you wherever you go.",
      },
      {
        ref: "Psalm 23:4",
        text: "Even though I walk through the valley of the shadow of death, I will fear no evil, for you are with me. Your rod and your staff, they comfort me.",
      },
    ],
  },
  weariness: {
    match: /tired|weary|exhaust|burned out|burnt out|drained|worn out|no energy/i,
    verses: [
      {
        ref: "Matthew 11:28-29",
        text: "Come to me, all you who labor and are heavily burdened, and I will give you rest. Take my yoke upon you and learn from me, and you will find rest for your souls.",
      },
      {
        ref: "Isaiah 40:31",
        text: "But those who wait for the LORD will renew their strength. They will mount up with wings like eagles. They will run, and not be weary. They will walk, and not faint.",
      },
    ],
  },
  sadness: {
    match: /sad|down|depress|discourag|hopeless|despair|grief|grieving|loss|mourning|heartbroken|broken/i,
    verses: [
      {
        ref: "Psalm 34:18",
        text: "The LORD is near to those who have a broken heart, and saves those who have a crushed spirit.",
      },
      { ref: "Psalm 147:3", text: "He heals the broken in heart, and binds up their wounds." },
      {
        ref: "Revelation 21:4",
        text: "He will wipe away every tear from their eyes. Death will be no more; neither will there be mourning, nor crying, nor pain any more.",
      },
    ],
  },
  loneliness: {
    match: /lonely|alone|isolated|abandoned|no one/i,
    verses: [
      {
        ref: "Deuteronomy 31:6",
        text: "Be strong and courageous. Don't be afraid; for the LORD your God himself is who goes with you. He will not fail you nor forsake you.",
      },
      {
        ref: "Hebrews 13:5",
        text: "He has said, 'I will in no way leave you, neither will I in any way forsake you.'",
      },
    ],
  },
  anger: {
    match: /angry|anger|frustrat|furious|bitter|resent|rage/i,
    verses: [
      {
        ref: "Ephesians 4:26",
        text: "Be angry, and don't sin. Don't let the sun go down on your wrath.",
      },
      {
        ref: "Proverbs 15:1",
        text: "A gentle answer turns away wrath, but a harsh word stirs up anger.",
      },
    ],
  },
  guidance: {
    match: /lost|confus|decision|don't know|do not know|unsure|direction|guidance|what to do/i,
    verses: [
      {
        ref: "Proverbs 3:5-6",
        text: "Trust in the LORD with all your heart, and don't lean on your own understanding. In all your ways acknowledge him, and he will make your paths straight.",
      },
      {
        ref: "James 1:5",
        text: "If any of you lacks wisdom, let him ask of God, who gives to all liberally and without reproach, and it will be given to him.",
      },
    ],
  },
  gratitude: {
    match: /grateful|thankful|blessed|joy|happy|good day|celebrat/i,
    verses: [
      {
        ref: "1 Thessalonians 5:16-18",
        text: "Always rejoice. Pray without ceasing. In everything give thanks, for this is the will of God in Christ Jesus toward you.",
      },
      {
        ref: "Psalm 118:24",
        text: "This is the day that the LORD has made. We will rejoice and be glad in it!",
      },
    ],
  },
};

const GENERAL: Verse[] = [
  {
    ref: "Psalm 46:1",
    text: "God is our refuge and strength, a very present help in trouble.",
  },
  {
    ref: "Lamentations 3:22-23",
    text: "It is because of the LORD's loving kindnesses that we are not consumed, because his compassion doesn't fail. They are new every morning.",
  },
];

export function createScriptureTools() {
  return {
    find_scripture: tool({
      description:
        "Find scripture passages that speak to how the user is feeling. Pass their emotional " +
        "state in their own words (e.g. 'stressed about work', 'afraid', 'grieving'). Returns " +
        "relevant verses (reference + text) to weave into a short spoken encouragement.",
      inputSchema: z.object({
        feeling: z.string().describe("How the user says they feel, in their words"),
      }),
      execute: async ({ feeling }) => {
        const hit = Object.entries(THEMES).find(([, t]) => t.match.test(feeling));
        const verses = hit ? hit[1].verses : GENERAL;
        return { theme: hit ? hit[0] : "general", verses: verses.slice(0, 3) };
      },
    }),
  };
}
