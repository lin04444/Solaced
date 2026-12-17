// Editorial curation. Collections are recipes: search targets (a title and
// its author) and catalogue queries. What appears is only what a catalogue
// actually returns for them; a target with no good match is left out.
// Collection names are editorial — nothing here claims popularity or sales.

export interface Target {
  title: string
  author: string
  /** Search under this title instead (e.g. the first book of a series) */
  query?: string
  /** Series name, for series collections */
  series?: string
}

export interface QueryRecipe {
  subject?: string
  /** Several subjects, searched side by side */
  subjects?: string[]
  text?: string
  publishers?: string[]
  order?: 'newest' | 'relevance'
  /** Allow later volumes of a series (new-release shelves) */
  laterVolumes?: boolean
  /** Only books first published in or after this year */
  fromYear?: number
}

export interface Collection {
  id: string
  title: string
  /** One quiet line under the title */
  note?: string
  targets: Target[]
  /** Fills up with real catalogue results after the curated targets */
  recipe?: QueryRecipe
  /** Show as a series shelf (first volume plus volume count) */
  series?: boolean
}

const T = (title: string, author: string, extra: Partial<Target> = {}): Target => ({ title, author, ...extra })

// The starting points the storefront is built around.
export const SOLO_LEVELING = T('Solo Leveling', 'Chugong', { series: 'Solo Leveling' })
export const OVERLORD = T('Overlord', 'Kugane Maruyama', { series: 'Overlord' })
export const REZERO = T('Re:ZERO', 'Tappei Nagatsuki', { query: 'Re:ZERO Starting Life in Another World', series: 'Re:ZERO' })
export const ORV = T("Omniscient Reader's Viewpoint", 'singNsong', { series: "Omniscient Reader's Viewpoint" })
export const TBATE = T('The Beginning After the End', 'TurtleMe', { series: 'The Beginning After the End' })
export const BOOKWORM = T('Ascendance of a Bookworm', 'Miya Kazuki', { series: 'Ascendance of a Bookworm' })
export const MUSHOKU = T('Mushoku Tensei', 'Rifujin na Magonote', { query: 'Mushoku Tensei Jobless Reincarnation', series: 'Mushoku Tensei' })
// Yen On publishes the licensed English edition as “Lord of Mysteries”.
export const LOTM = T('Lord of Mysteries', 'Cuttlefish That Loves Diving', { series: 'Lord of Mysteries' })
export const SHADOW_SLAVE = T('Shadow Slave', 'Guiltythree', { series: 'Shadow Slave' })
export const APOTHECARY = T('The Apothecary Diaries', 'Natsu Hyuuga', { series: 'The Apothecary Diaries' })
export const SAO = T('Sword Art Online', 'Reki Kawahara', { series: 'Sword Art Online' })
export const DUNE = T('Dune', 'Frank Herbert')
export const WAY_OF_KINGS = T('The Way of Kings', 'Brandon Sanderson', { series: 'The Stormlight Archive' })
export const MISTBORN = T('Mistborn', 'Brandon Sanderson', { query: 'Mistborn The Final Empire', series: 'Mistborn' })
export const THREE_BODY = T('The Three-Body Problem', 'Cixin Liu')
export const RED_RISING = T('Red Rising', 'Pierce Brown', { series: 'Red Rising' })
export const WANDERING_INN = T('The Wandering Inn', 'pirateaba', { series: 'The Wandering Inn' })
export const CRADLE = T('Unsouled', 'Will Wight', { series: 'Cradle' })
export const MOTHER_OF_LEARNING = T('Mother of Learning', 'Domagoj Kurmaić', { series: 'Mother of Learning' })
export const DCC = T('Dungeon Crawler Carl', 'Matt Dinniman', { series: 'Dungeon Crawler Carl' })

export const STARTING_TARGETS = [
  SOLO_LEVELING, OVERLORD, REZERO, ORV, TBATE, BOOKWORM, MUSHOKU, LOTM, SHADOW_SLAVE, APOTHECARY,
  SAO, DUNE, WAY_OF_KINGS, MISTBORN, THREE_BODY, RED_RISING, WANDERING_INN, CRADLE, MOTHER_OF_LEARNING, DCC,
]

// Publishers whose books make up the modern sections; used to keep dynamic
// "recent" shelves free of low-quality or unofficial editions.
export const TRUSTED_PUBLISHERS = [
  'Yen On', 'Yen Press', 'Ize Press', 'J-Novel Club', 'Seven Seas', 'Kodansha', 'Vertical', 'VIZ', 'One Peace Books', 'Cross Infinite World',
  'Tor', 'Tor Books', 'Tor Publishing Group', 'Tordotcom', 'Orbit', 'Del Rey', 'Ace', 'DAW', 'Gollancz', 'Harper Voyager', 'Voyager', 'Saga Press',
  'Podium', 'Aethon', 'Mountaindale', 'Wuxiaworld', 'Bantam', 'Penguin', 'Random House', 'Knopf', 'Doubleday', 'Riverhead', 'Scribner',
  'Simon & Schuster', 'HarperCollins', 'Hodder', 'Head of Zeus', 'Titan', 'Angry Robot', 'Solaris', 'Subterranean', 'Bloomsbury', 'Faber',
  'Pan Macmillan', 'Macmillan', 'St. Martin', 'Little, Brown', 'Hachette', 'Atria', 'Ballantine', 'Berkley', 'Erewhon', 'Gallery',
]

export const COLLECTIONS: Collection[] = [
  {
    id: 'featured', title: 'Featured Novels', note: 'Where Solaced’s shelves begin',
    targets: [LOTM, SOLO_LEVELING, THREE_BODY, OVERLORD, WAY_OF_KINGS, ORV, DUNE, BOOKWORM, SHADOW_SLAVE, RED_RISING, MUSHOKU, DCC],
  },
  {
    id: 'beyond', title: 'Worlds Beyond Reality', note: 'Other worlds, built in full',
    targets: [DUNE, WAY_OF_KINGS, LOTM, OVERLORD, THREE_BODY, MISTBORN, RED_RISING, SOLO_LEVELING, REZERO, APOTHECARY],
  },
  {
    id: 'serials', title: 'Webnovels and Serials', note: 'Stories first published chapter by chapter',
    targets: [LOTM, SHADOW_SLAVE, TBATE, WANDERING_INN, MOTHER_OF_LEARNING, ORV, DCC, SOLO_LEVELING,
      T('The Primal Hunter', 'Zogarth'), T('He Who Fights with Monsters', 'Shirtaloon'), T('Beware of Chicken', 'Casualfarmer')],
  },
  {
    id: 'light-novels', title: 'Japanese Light Novels',
    targets: [OVERLORD, REZERO, BOOKWORM, MUSHOKU, APOTHECARY, SAO,
      T('That Time I Got Reincarnated as a Slime', 'Fuse', { series: 'That Time I Got Reincarnated as a Slime' }),
      T('The Saga of Tanya the Evil', 'Carlo Zen', { series: 'The Saga of Tanya the Evil' }),
      T('Spice and Wolf', 'Isuna Hasekura', { series: 'Spice and Wolf' })],
    recipe: { publishers: ['Yen On', 'J-Novel Club', 'Seven Seas'], subject: 'light novels', order: 'newest' },
  },
  {
    id: 'korean', title: 'Korean Fantasy',
    targets: [SOLO_LEVELING, ORV,
      T('Trash of the Count’s Family', 'Yu Ryeo Han'), T('Second Life Ranker', 'Sadoyeon'),
      T('Return of the Mount Hua Sect', 'Biga'), T('The Novel’s Extra', 'Jee Gab Song')],
    recipe: { publishers: ['Ize Press'], order: 'newest' },
  },
  {
    id: 'progression', title: 'Progression Fantasy', note: 'Growth, power and patience',
    targets: [CRADLE, MOTHER_OF_LEARNING, WANDERING_INN, DCC,
      T('He Who Fights with Monsters', 'Shirtaloon'), T('Beware of Chicken', 'Casualfarmer'),
      T('Defiance of the Fall', 'TheFirstDefier'), T('The Primal Hunter', 'Zogarth'), T('Azarinth Healer', 'Rhaegar')],
  },
  {
    id: 'epic', title: 'Epic Fantasy',
    targets: [WAY_OF_KINGS, MISTBORN,
      T('The Name of the Wind', 'Patrick Rothfuss'), T('The Eye of the World', 'Robert Jordan'),
      T('The Fifth Season', 'N. K. Jemisin'), T('The Priory of the Orange Tree', 'Samantha Shannon'),
      T('The Lies of Locke Lamora', 'Scott Lynch')],
  },
  {
    id: 'scifi', title: 'Science Fiction',
    targets: [DUNE, THREE_BODY, RED_RISING,
      T('Project Hail Mary', 'Andy Weir'), T('Children of Time', 'Adrian Tchaikovsky'), T('Hyperion', 'Dan Simmons'),
      T('Leviathan Wakes', 'James S. A. Corey'), T('A Memory Called Empire', 'Arkady Martine')],
  },
  {
    id: 'contemporary', title: 'Contemporary Fiction',
    targets: [T('Tomorrow, and Tomorrow, and Tomorrow', 'Gabrielle Zevin'), T('The Midnight Library', 'Matt Haig'),
      T('Klara and the Sun', 'Kazuo Ishiguro'), T('Demon Copperhead', 'Barbara Kingsolver'),
      T('Lessons in Chemistry', 'Bonnie Garmus'), T('Normal People', 'Sally Rooney'), T('Intermezzo', 'Sally Rooney')],
  },
  {
    id: 'series', title: 'Series to Follow', note: 'Begin at the first volume', series: true,
    targets: [SOLO_LEVELING, OVERLORD, REZERO, BOOKWORM, MUSHOKU, SAO, APOTHECARY, RED_RISING, DCC, WAY_OF_KINGS, CRADLE],
  },
]

/** A dynamic shelf: books first published in the last two years from established publishers. */
export function recentReleases(now = new Date()): Collection {
  return {
    id: 'recent', title: 'Recent Releases', note: `Fantasy and science fiction since ${now.getFullYear() - 1}`,
    targets: [],
    recipe: { subjects: ['fantasy', 'science fiction', 'light novels'], order: 'newest', laterVolumes: true, fromYear: now.getFullYear() - 1, publishers: TRUSTED_PUBLISHERS },
  }
}

export interface Genre {
  id: string
  title: string
  /** Catalogue subject used for the open-ended part of the genre page */
  subject: string
  seeds: Target[]
}

export const GENRES: Genre[] = [
  { id: 'progression', title: 'Progression Fantasy', subject: 'progression fantasy', seeds: COLLECTIONS.find(c => c.id === 'progression')!.targets },
  { id: 'litrpg', title: 'LitRPG', subject: 'LitRPG', seeds: [DCC, T('He Who Fights with Monsters', 'Shirtaloon'), T('Azarinth Healer', 'Rhaegar'), T('Defiance of the Fall', 'TheFirstDefier'), T('Awaken Online', 'Travis Bagwell'), T('The Primal Hunter', 'Zogarth')] },
  { id: 'cultivation', title: 'Cultivation', subject: 'cultivation', seeds: [CRADLE, T('Beware of Chicken', 'Casualfarmer'), T('A Thousand Li', 'Tao Wong'), T('Forge of Destiny', 'Yrsillar'), T('Reverend Insanity', 'Gu Zhen Ren')] },
  { id: 'light-novels', title: 'Light Novels', subject: 'light novels', seeds: COLLECTIONS.find(c => c.id === 'light-novels')!.targets },
  { id: 'korean', title: 'Korean Fantasy', subject: 'Korean fiction', seeds: COLLECTIONS.find(c => c.id === 'korean')!.targets },
  { id: 'japanese', title: 'Japanese Fantasy', subject: 'Japanese fiction', seeds: [OVERLORD, REZERO, MUSHOKU, BOOKWORM, SAO, T('That Time I Got Reincarnated as a Slime', 'Fuse')] },
  { id: 'chinese', title: 'Chinese Fantasy', subject: 'Chinese fiction', seeds: [LOTM, T('Heaven Official’s Blessing', 'Mo Xiang Tong Xiu'), T('Grandmaster of Demonic Cultivation', 'Mo Xiang Tong Xiu'), T('The Scum Villain’s Self-Saving System', 'Mo Xiang Tong Xiu'), T('Thousand Autumns', 'Meng Xi Shi'), T('Reverend Insanity', 'Gu Zhen Ren')] },
  { id: 'dark', title: 'Dark Fantasy', subject: 'dark fantasy', seeds: [SHADOW_SLAVE, T('The Blade Itself', 'Joe Abercrombie'), T('Prince of Thorns', 'Mark Lawrence'), T('The Poppy War', 'R. F. Kuang'), T('Gideon the Ninth', 'Tamsyn Muir'), T('The Black Company', 'Glen Cook')] },
  { id: 'epic', title: 'Epic Fantasy', subject: 'epic fantasy', seeds: COLLECTIONS.find(c => c.id === 'epic')!.targets },
  { id: 'scifi', title: 'Science Fiction', subject: 'science fiction', seeds: COLLECTIONS.find(c => c.id === 'scifi')!.targets },
  { id: 'contemporary', title: 'Contemporary Fiction', subject: 'contemporary fiction', seeds: COLLECTIONS.find(c => c.id === 'contemporary')!.targets },
]

/** Titles and authors offered as search suggestions. */
export function suggestionPool(): { label: string; kind: 'title' | 'author' | 'series' }[] {
  const out = new Map<string, { label: string; kind: 'title' | 'author' | 'series' }>()
  const all = [...STARTING_TARGETS, ...COLLECTIONS.flatMap(c => c.targets), ...GENRES.flatMap(g => g.seeds)]
  for (const t of all) {
    out.set('t:' + t.title, { label: t.title, kind: 'title' })
    out.set('a:' + t.author, { label: t.author, kind: 'author' })
    if (t.series && t.series !== t.title) out.set('s:' + t.series, { label: t.series, kind: 'series' })
  }
  return [...out.values()]
}
