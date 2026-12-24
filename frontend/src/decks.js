/**
 * Guided ASL Practice Decks & Verified CC BY 3.0 Sample Fixture.
 *
 * v7 ordering: Lead with the 4 most reliable single/short signs first
 * (Hello -> Thank you -> Book -> Sorry, all verified 5/5 against Sign-Speak IRIS 5),
 * placing less reliable "Please" later in the sequence while keeping every sign available.
 */

export const SAMPLE_CLIP_FIXTURE = {
  id: "sample-asl-book",
  deckId: "family-reading",
  phraseId: "family-read-book",
  videoUrl: "./assets/clips/asl_book_ccby3.mp4",
  durationSeconds: 13.847,
  attribution: {
    title: "ASL BOOK",
    author: "Richard Goodrow",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:ASL_BOOK.ogv",
    licenseName: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0",
    consentNote:
      "Publicly shared by the signer under Creative Commons Attribution 3.0 (CC BY 3.0) on Wikimedia Commons; converted from OGV to MP4 with audio removed.",
  },
  // Authentic Sign-Speak v1 iris.5.glance output captured Dec 17, 2026 (0.115 credits)
  realSignSpeakResult: {
    id: "slrtx_41591dd8731c418faef4bf4f788cd2db",
    status: "completed",
    model: "iris.5.glance",
    text: "Books. Every day, my daughter and I read a book together.",
    confidence: 0.9785614242786174,
    segments: [
      {
        id: "seg_c4625696a88b45da9c713bb1e7133b33",
        start: 1.001,
        end: 2.169,
        text: "Books.",
      },
      {
        id: "seg_cd62b9e52cc34d559bec027e8bca71b7",
        start: 5.072,
        end: 10.644,
        text: "Every day, my daughter and I read a book together.",
      },
    ],
    usage: { input_seconds: 13.847 },
  },
};

export const CACHED_AVATAR_REFS = {
  "greet-hello-meet": {
    phraseId: "greet-hello-meet",
    deckId: "everyday-greetings",
    text: "Hello, nice to meet you.",
    videoUrl: "./assets/clips/avatar_hello_slg3.mp4",
    model: "slg.3.sm",
    avatar: "default-female",
    durationSec: 1.5,
    generationId: "slggen_9dbac9ace5194674912c45ecd40dd047",
  },
};

export const PRACTICE_DECKS = [
  {
    id: "starter-signs",
    title: "Start Here (Most Reliable)",
    shortLabel: "Start Here",
    description: "Four everyday signs that Sign-Speak recognizes most reliably on your very first try.",
    icon: "star",
    phrases: [
      {
        id: "starter-hello",
        target: "Hello",
        acceptedVariants: ["Hi", "Hey", "Hello there", "Hi, nice to meet you", "Hello, nice to meet you"],
        difficulty: "Word",
        hint: "hello greeting",
        paceTip: "Bring your open hand up to your forehead like a friendly salute and sweep smoothly outward.",
        framingTip: "Keep your head, shoulders, and both hands comfortably inside the frame.",
      },
      {
        id: "starter-thank-you",
        target: "Thank you",
        acceptedVariants: ["Thank you very much", "Thanks", "Thanks so much", "Thanks a lot"],
        difficulty: "Phrase",
        hint: "thank you gratitude",
        paceTip: "Touch your chin with flat fingertips and move smoothly forward toward the camera.",
        framingTip: "Face the camera with good light on your face and hands.",
      },
      {
        id: "family-book",
        target: "Book",
        acceptedVariants: ["Books", "A book", "The book"],
        difficulty: "Word",
        hint: "book reading",
        paceTip: "Bring palms together and open them smoothly like a book cover; hold briefly without rushing.",
        framingTip: "Keep both hands at chest height so the opening motion is clearly visible.",
      },
      {
        id: "starter-sorry",
        target: "Sorry",
        acceptedVariants: ["I'm sorry", "I am sorry", "So sorry"],
        difficulty: "Word",
        hint: "sorry apology",
        paceTip: "Make a gentle circular motion on your chest with a closed fist and a caring expression.",
        framingTip: "Keep your chest and shoulders centered with good front lighting.",
      },
    ],
  },
  {
    id: "everyday-greetings",
    title: "Everyday Greetings",
    shortLabel: "Greetings",
    description: "Polite, welcoming introductions for meeting someone new.",
    icon: "wave",
    phrases: [
      {
        id: "greet-hello-meet",
        target: "Hello, nice to meet you.",
        hasCachedAvatar: true,
        acceptedVariants: ["Hi, nice to meet you", "Hello nice meeting you", "Nice to meet you"],
        difficulty: "Phrase",
        hint: "greeting introduction",
        paceTip: "Keep a warm, open expression and sign continuously from HELLO into NICE TO MEET YOU.",
        framingTip: "Center your head and upper chest so signs near the forehead stay fully inside the frame.",
      },
      {
        id: "greet-thank-you",
        target: "Thank you very much.",
        acceptedVariants: ["Thank you", "Thanks", "Thanks so much"],
        difficulty: "Phrase",
        hint: "polite gratitude",
        paceTip: "Move smoothly outward from the chin; avoid exaggerating the speed too slowly.",
        framingTip: "Face the camera directly with neutral background contrast behind your hands.",
      },
      {
        id: "greet-good-morning",
        target: "Good morning, how are you?",
        acceptedVariants: ["Good morning how are you", "Morning, how are you"],
        difficulty: "Phrase",
        hint: "morning greeting",
        paceTip: "Pair HOW ARE YOU with a slight forward lean and questioning brow.",
        framingTip: "Keep both arms visible from chest to chin.",
      },
      {
        id: "greet-please",
        target: "Please",
        acceptedVariants: ["Please help", "Yes please"],
        difficulty: "Word",
        hint: "polite request",
        paceTip: "Make a smooth, natural circular motion on the chest with an open palm for 2–3 seconds.",
        framingTip: "Wear a solid-colored top that contrasts with your skin tone if possible.",
      },
    ],
  },
  {
    id: "daily-essentials",
    title: "Daily Essentials",
    shortLabel: "Essentials",
    description: "Practical phrases for everyday conversations and learning.",
    icon: "compass",
    phrases: [
      {
        id: "ess-learning-asl",
        target: "I am learning ASL.",
        acceptedVariants: ["I'm learning ASL", "I am learning sign language", "I'm learning sign language"],
        difficulty: "Phrase",
        hint: "learning ASL sign language",
        paceTip: "Keep a steady rhythm — natural conversational speed beats overly stiff textbook pauses.",
        framingTip: "Ensure both hands stay between waist and forehead inside the camera frame.",
      },
      {
        id: "ess-water",
        target: "I need water, please.",
        acceptedVariants: ["I need water", "Water please", "May I have water"],
        difficulty: "Phrase",
        hint: "water drink",
        paceTip: "Keep the W handshape clear near the chin without blocking your whole mouth.",
        framingTip: "Front lighting helps fingers stay crisp and readable.",
      },
      {
        id: "ess-bathroom",
        target: "Where is the bathroom?",
        acceptedVariants: ["Where is the restroom", "Where's the bathroom", "Where's the restroom", "Bathroom where"],
        difficulty: "Phrase",
        hint: "bathroom restroom location",
        paceTip: "Furrow eyebrows slightly for WH-questions (WHERE) in ASL.",
        framingTip: "Stay centered and keep hands at mid-chest level.",
      },
      {
        id: "ess-repeat-slowly",
        target: "Can you repeat that slowly?",
        acceptedVariants: ["Please repeat that slowly", "Can you sign that again slowly", "Repeat slowly please"],
        difficulty: "Sentence",
        hint: "repeat again slowly",
        paceTip: "Use raised eyebrows for a polite yes/no question.",
        framingTip: "Leave a little headroom above your head so upward hand motions aren't clipped.",
      },
    ],
  },
  {
    id: "family-reading",
    title: "Family & Reading",
    shortLabel: "Family",
    description: "Warm everyday phrases about family and reading together — includes our one-click verified sample clip.",
    icon: "book",
    phrases: [
      {
        id: "family-love-family",
        target: "I love my family.",
        acceptedVariants: ["I love my family very much", "Love my family"],
        difficulty: "Phrase",
        hint: "family love",
        paceTip: "Include natural facial expression — non-manual markers carry meaning in ASL.",
        framingTip: "Ensure your face and shoulders are well-lit without bright windows behind you.",
      },
      {
        id: "family-read-together",
        target: "Let's read together.",
        acceptedVariants: ["We read together", "Read together", "Let us read together"],
        difficulty: "Phrase",
        hint: "reading together",
        paceTip: "Flow smoothly from READ into TOGETHER at a natural conversational rhythm.",
        framingTip: "Step back about an arm's length so your elbows stay in view.",
      },
      {
        id: "family-read-book",
        target: "Every day, my daughter and I read a book together.",
        acceptedVariants: [
          "Books. Every day, my daughter and I read a book together.",
          "My daughter and I read a book together every day.",
          "Every day my daughter and I read together.",
        ],
        difficulty: "Sentence",
        hint: "family reading book daughter",
        paceTip: "Sign at a relaxed, conversational pace rather than freezing between signs — IRIS 5 reads natural flow best.",
        framingTip: "Keep your upper torso, face, and both hands comfortably inside the frame with soft front lighting.",
        hasSampleClip: true,
      },
    ],
  },
  {
    id: "emergency-help",
    title: "Emergency & Help",
    shortLabel: "Help",
    description: "High-clarity phrases for urgent moments and accessibility support.",
    icon: "shield",
    phrases: [
      {
        id: "help-are-you-ok",
        target: "Are you okay?",
        acceptedVariants: ["Are you ok", "You okay", "You ok"],
        difficulty: "Phrase",
        hint: "check wellbeing okay",
        paceTip: "Use raised eyebrows to signal a yes/no question.",
        framingTip: "Keep hands at chest height and face the camera.",
      },
      {
        id: "help-need-help",
        target: "I need help, please.",
        acceptedVariants: ["I need help", "Help me please", "Please help", "Help me"],
        difficulty: "Phrase",
        hint: "emergency help",
        paceTip: "Sign clearly and firmly at natural pace; repeat once if you want extra clarity.",
        framingTip: "Keep both hands well inside the frame against a plain background.",
      },
      {
        id: "help-call-doctor",
        target: "Please call a doctor.",
        acceptedVariants: ["Call a doctor", "I need a doctor", "Need a doctor"],
        difficulty: "Phrase",
        hint: "doctor medical emergency",
        paceTip: "Keep wrist-tap motion for DOCTOR clear and visible to the lens.",
        framingTip: "Avoid standing directly in front of a bright window.",
      },
      {
        id: "help-deaf-hoh",
        target: "I am deaf or hard of hearing.",
        acceptedVariants: ["I am deaf", "I'm deaf", "I am hard of hearing", "I'm hard of hearing"],
        difficulty: "Sentence",
        hint: "deaf hard of hearing accessibility",
        paceTip: "Sign steadily with clear facial expression.",
        framingTip: "Ensure your ear, cheek, and chest stay clearly visible.",
      },
    ],
  },
];

export function findPhrase(deckId, phraseId) {
  const deck = PRACTICE_DECKS.find((d) => d.id === deckId) || PRACTICE_DECKS[0];
  const phrase = deck.phrases.find((p) => p.id === phraseId) || deck.phrases[0];
  return { deck, phrase };
}
