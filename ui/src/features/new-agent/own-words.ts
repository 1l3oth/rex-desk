// What somebody asks for in own words, found with a few word rules in English, Korean and Khmer. No AI is asked, so the answer is there
// while they type. No imports: a test loads this file as it is.
export type Kind = 'email' | 'booking' | 'english' | 'korean' | 'video' | 'money' | 'trip' | 'meal' | 'page' | 'code' | 'picture' | 'notes' | 'study' | 'write';

// The first rule that fits wins, so the special ones stand before the general ones (English before study, a web page before writing).
// Khmer has no spaces between words: ដំណើរ is a trip but ដំណើរការ is "to run", and បាយ is rice but also the end of សប្បាយ.
const RULES: [Kind, RegExp][] = [
  ['email', /e-?mails?\b|inbox|gmail|outlook|이메일|메일|អ៊ីមែល|អ៊ីម៉ែល/i],
  ['booking', /booking|appointment|reserv|calendar|schedule|예약|일정|캘린더|스케줄|ណាត់ជួប|ការណាត់|ការកក់|កក់|ប្រតិទិន|កាលវិភាគ/i],
  ['english', /english|grammar|ielts|toefl|toeic|영어|토익|토플|អង់គ្លេស/i],
  ['korean', /korean|hangul|topik|한국어|한글|កូរ៉េ/i],
  ['video', /video|film|\bclips?\b|reels?\b|youtube|tiktok|shorts|영상|비디오|유튜브|틱톡|쇼츠|릴스|វីដេអូ|យូធូប|តិកតុក|ទិកតុក/i],
  ['money', /invoices?|receipts?|\bbills?\b|money|expenses?|budget|\btax|salary|\bpay|청구서|인보이스|영수증|가계부|지출|예산|세금|월급|급여|돈을|돈 관리|វិក្កយបត្រ|វិក័យប័ត្រ|បង្កាន់ដៃ|ចំណាយ|ថវិកា|ពន្ធ|លុយ|ប្រាក់/i],
  ['trip', /\btrips?\b|travel|holiday|vacation|flights?\b|hotel|여행|휴가|항공권|비행기|호텔|숙소|ដំណើរ(?!ការ)|ទេសចរណ៍|ដើរលេង|សណ្ឋាគារ|យន្តហោះ|វិស្សមកាល/i],
  ['meal', /\bcook|recipe|\bmeals?\b|\bfood\b|dinner|\beat\b|요리|레시피|식단|식사|반찬|저녁밥|장보기|ម្ហូប|ចម្អិន|អាហារ|(?<!សប្)បាយ/i],
  ['page', /web ?sites?|web ?pages?|landing|homepage|portfolio|웹 ?사이트|홈페이지|웹 ?페이지|포트폴리오|គេហទំព័រ|វេបសាយ|វ៉ិបសាយ|វ៉េបសាយ/i],
  ['code', /\bapps?\b|\bcode|coding|\bbugs?\b|program|software|\bgames?\b|script|앱|코드|코딩|버그|프로그램|소프트웨어|게임|កម្មវិធី|កូដ|ហ្គេម|សូហ្វវែរ/i],
  ['picture', /photos?|pictures?|\blogo|poster|design|\bdraw|images?|사진|그림|로고|포스터|디자인|이미지|រូបភាព|រូបថត|ឡូហ្គោ|គូរ|ការរចនា/i],
  ['notes', /\bnotes?\b|meeting|minutes|\btasks?\b|to-?do|remind|메모|노트|회의|할 ?일|알림|알려 ?줘|កំណត់ត្រា|កំណត់ចំណាំ|ប្រជុំ|កិច្ចការ(?!ផ្ទះ|សាលា)|រំលឹក/i],
  ['study', /study|\bexams?\b|school|homework|\bmath|learn|공부|시험|학교|숙제|수학|배우|រៀន|សិក្សា|ប្រឡង|កិច្ចការផ្ទះ|កិច្ចការសាលា|គណិត/i],
  ['write', /\bwrite|writing|\bposts?\b|\bblog|story|\bbooks?\b|caption|facebook|instagram|article|novel|글쓰기|글을|글 |쓰기|포스트|블로그|이야기|소설|기사|인스타|페이스북|សរសេរ|អត្ថបទ|រឿង|សៀវភៅ|ហ្វេសប៊ុក|បង្ហោះ/i],
];
export const kindOf = (words: string): Kind | '' => RULES.find(([, rule]) => rule.test(words))?.[0] || '';

// The desk takes a name once and compares it by its letters and numbers only (slugOf in src/specialists.js): a taken one gets the next number.
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
export function freeName(name: string, taken: string[]) {
  const used = new Set(taken.map(plain));
  for (let number = 1; ; number++) { const next = number === 1 ? name : `${name.slice(0, 36)} ${number}`; if (!used.has(plain(next))) return next; }
}
