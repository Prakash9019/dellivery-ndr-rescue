/**
 * Reads addresses with ordinary code, and masks personal data before anything
 * reaches the LLM. Legal does not allow addresses or phone numbers in AI logs,
 * so the LLM is never asked to extract an address.
 */

export interface AddressParts {
  line1?: string;
  landmark?: string;
  pincode?: string;
  /** Digits given as a pincode that are not 6 long, such as "40002". */
  badPincode?: string;
}

const PIN_WORD = String.raw`(?:pin\s*-?\s*code|pin|पिन\s*कोड|पिन|பின்\s*கோடு|பின்)`;
const PINCODE = /(?<!\d)([1-9]\d{2})\s?(\d{3})(?!\d)/;
const BAD_PINCODE = /(?<![\d-])(\d{5}|\d{7,8})(?!\d)/;
const PHONE = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

/** Words that start a building or plot. */
const UNIT = /(?:\b(?:flat|house|h\.?\s?no|plot|door|shop|block|tower|villa|room|bungalow|quarter|apartment no)\b|मकान|फ्लैट|फ़्लैट|प्लॉट|घर नंबर|வீடு எண்|பிளாட்|கதவு எண்)/i;
/** "B-17", "12/4", or "108," at the start of a clause. */
const UNIT_NUMBER = /(?:\b[a-z]{1,2}-?\d{1,4}[a-z]?\b|\b\d{1,4}\/\d{1,4}\b|^\s*\d{1,4}[a-z]?\s*$|^\s*\d{1,4}[a-z]?\s+[a-z])/i;
const AREA = /(?:\b(?:street|road|rd|nagar|colony|apartments?|apts?|sector|lane|cross|layout|enclave|society|extension|phase|vihar|puram|marg|gali|chowk|bazaar|lines|towers?|residency|heights)\b|गली|कॉलोनी|नगर|सेक्टर|रोड|अपार्टमेंट|தெரு|நகர்|சாலை|காலனி)/i;

const LANDMARK_BEFORE = /(?:\blandmark\b|लैंडमार्क|அடையாளம்)\s*(?:is|hai|है|:|-)?\s*([^,.।\n]+)/i;
const LANDMARK_NEAR = /\b(?:near|opposite|opp\.?|behind|next to|beside|in front of)\s+(?:the\s+)?([^,.।\n]+)/i;
const LANDMARK_AFTER = /([^,.।\n]+?)\s*(?:\bke (?:paas|pass|pas|saamne|samne|peeche|piche|bagal)\b|के (?:पास|सामने|पीछे|बगल)|அருகில்|எதிரில்|பின்னால்|பக்கத்தில்)/i;

/** Clauses that are about something other than the address. */
const NOT_ADDRESS = /(?:\b(?:tomorrow|today|morning|afternoon|evening|deliver|please|thanks|days?|din|baje|am|pm|rs|rupees|kal|parso|parson|aaj|subah|dopahar|shaam|bhej|galat|wrong|missing|sorry|yes|haan|incomplete)\b|कल|दिन|बजे|परसों|आज|सुबह|दोपहर|शाम|गलत|भेज|धन्यवाद|நாளை|இன்று|காலை|மதியம்|மாலை|தவறு)/i;

const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/^[\s,:;-]+|[\s,:;-]+$/g, '').trim();

/** Pulls address parts out of a message. Returns {} when it holds no address. */
export function parseAddress(message: string): AddressParts {
  const parts: AddressParts = {};
  let text = message.replace(PHONE, ' ');

  const pin = text.match(PINCODE);
  if (pin) {
    parts.pincode = pin[1] + pin[2];
    text = cutPincode(text, pin[0]);
  } else {
    const bad = text.match(BAD_PINCODE);
    if (bad) {
      parts.badPincode = bad[1];
      text = cutPincode(text, bad[1]);
    }
  }

  const landmark = text.match(LANDMARK_BEFORE) ?? text.match(LANDMARK_NEAR) ?? text.match(LANDMARK_AFTER);
  if (landmark) {
    const value = tidy(landmark[1].replace(/\s(?:hai|है)$/i, ''));
    if (value) {
      parts.landmark = value;
      text = text.replace(landmark[0], ' , ');
    }
  }

  const line1 = readLine1(text);
  if (line1) parts.line1 = line1;
  // "Come to the gate near the school" is not an address on its own.
  if (parts.landmark && !parts.line1 && !parts.pincode && !parts.badPincode && !LANDMARK_BEFORE.test(message)) {
    delete parts.landmark;
  }
  return parts;
}

function cutPincode(text: string, digits: string): string {
  const escaped = digits.replace(/\s/, String.raw`\s`);
  return text.replace(new RegExp(String.raw`${PIN_WORD}?\s*(?:is|hai|है|:|-)?\s*${escaped}(?:\s*(?:hai|है))?`, 'i'), ' , ');
}

function readLine1(text: string): string | undefined {
  const kept: string[] = [];
  for (const clause of text.split(/[,;।\n]|\.(?=\s|$)|:/).map(tidy).filter(Boolean)) {
    const unit = clause.search(UNIT);
    const signal = unit >= 0 || UNIT_NUMBER.test(clause) || AREA.test(clause);
    if (!kept.length) {
      // The address starts at the first clause that names a unit or number.
      if (unit >= 0 && /\d/.test(clause.slice(unit))) kept.push(tidy(clause.slice(unit)));
      else if (unit < 0 && signal && /\d/.test(clause) && !NOT_ADDRESS.test(clause)) {
        kept.push(tidy(clause.replace(/^.*?\b(?:is|address|hai|it's)\s+(?=\S*\d)/i, '')));
      } else if (AREA.test(clause) && !NOT_ADDRESS.test(clause)) kept.push(clause);
    } else if (!NOT_ADDRESS.test(clause)) {
      kept.push(clause);
    }
  }
  return kept.length ? kept.join(', ') : undefined;
}

export const hasAddress = (parts: AddressParts) => Object.keys(parts).length > 0;

/** Hides emails and phone numbers only. Shop questions need their other numbers, such as a budget. */
export const maskContacts = (message: string) => message.replace(/\S+@\S+/g, '[EMAIL]').replace(PHONE, '[PHONE]');

/** Only delivery vocabulary may leave the NDR service. Unknown words can be
 * names or address fragments even when no address pattern recognizes them. */
const SAFE_WORDS = new Set(`a an the i my me it is this that to for of on in at and or but
  yes no not do dont don't please sorry thanks thank okay ok correct wrong address
  deliver delivery parcel package order send bring tomorrow today day after morning afternoon evening night
  monday tuesday wednesday thursday friday saturday sunday cancel return cash online pay payment
  prepaid refund discount stop message messages contact human agent want need time later
  kal parso parson aaj subah shaam sham dopahar raat bhej bhejo bhejna karo kar do hai hain
  haan han nahi nahin ji sahi galat mujhe chahiye wapas paise baad mein mat
  कल आज परसों सुबह दोपहर शाम रात सोमवार मंगलवार बुधवार गुरुवार शुक्रवार शनिवार रविवार
  हाँ हां नहीं सही गलत भेज भेजो दीजिए चाहिए मुझे वापस रद्द पैसे ऑनलाइन संदेश बंद
  நாளை இன்று காலை மதியம் மாலை இரவு திங்கள் செவ்வாய் புதன் வியாழன் வெள்ளி சனி ஞாயிறு
  ஆம் ஆமாம் இல்லை சரி வேண்டும் வேண்டாம் அனுப்பு வாருங்கள் ரத்து பணம் ஆன்லைனில் நிறுத்துங்கள்`.split(/\s+/));

// Product and reporting terms are useful in shopping questions and reviews.
for (const word of `shirt shirts t-shirt jeans shorts jacket dress sneakers shoes bag bags watch
  cotton linen silk wool denim polyester leather fabric size fit fits small large loose tight
  sleeve sleeves collar colour color white black blue red green comfortable quality
  price cheap expensive stock product products reviews review rating stars good bad soft
  wash washing summer winter formal casual men women kids sales orders revenue profit
  customer customers returns delivery month week days report total average compare`.split(/\s+/)) SAFE_WORDS.add(word);
for (const word of ['भुगतान', 'करना', 'செலுத்த']) SAFE_WORDS.add(word);

export function maskForModel(message: string, name = ''): string {
  return maskPersonalData(message, name).replace(/[\p{L}\p{M}\p{N}'’]+/gu, (word) =>
    SAFE_WORDS.has(word.toLowerCase()) ? word : '[REDACTED]');
}

/** Returns text that is safe to send to an LLM: no phone, address, email, name or long number. */
export function maskPersonalData(message: string, customerName = ''): string {
  let text = maskContacts(message);
  const parts = parseAddress(message);
  if (parts.line1 || parts.landmark || parts.pincode || parts.badPincode) {
    const values = [parts.landmark, ...(parts.line1?.split(', ') ?? [])].filter((v): v is string => !!v);
    for (const value of values) text = text.split(value).join('[ADDRESS]');
    text = text.replace(PINCODE, '[PINCODE]');
  }
  for (const name of customerName.split(/\s+/).filter((part) => part.length > 2)) {
    text = text.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`), 'gi'), '[NAME]');
  }
  return text.replace(/\d{4,}/g, '[NUMBER]').replace(/(\[ADDRESS\][\s,]*)+/g, '[ADDRESS] ').trim();
}
