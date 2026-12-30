import type {
  DialogueChoice,
  ImpoundRecord,
  NpcPersonality,
  QteBeat,
  ServiceEncounter,
  ViolationReason,
} from '../types/game';

interface NpcProfile {
  name: string;
  initials: string;
  color: string;
  role: string;
}

const HONEST_NPCS: NpcProfile[] = [
  { name: 'Hannah Meyer', initials: 'HM', color: '#2da8b8', role: 'Pastry Chef' },
  { name: 'Greg Ortiz', initials: 'GO', color: '#48a868', role: 'Florist Delivery' },
  { name: 'Priya Nair', initials: 'PN', color: '#3e89c9', role: 'Clinic Nurse' },
];

const LIAR_NPCS: NpcProfile[] = [
  { name: 'Victor Sterling', initials: 'VS', color: '#c96845', role: 'Day Trader' },
  { name: 'Chloe Vance', initials: 'CV', color: '#b85c8a', role: 'Lifestyle Blogger' },
  { name: 'Bret Callahan', initials: 'BC', color: '#d98a2b', role: 'Real Estate Agent' },
];

const AGGRESSIVE_NPCS: NpcProfile[] = [
  { name: 'Rex Kowalski', initials: 'RK', color: '#e0523c', role: 'Gym Owner' },
  { name: 'Dante Vega', initials: 'DV', color: '#cf4234', role: 'Street Racer' },
  { name: 'Tasha Briggs', initials: 'TB', color: '#d95b26', role: 'Contractor' },
];

const SURPRISE_FLEET_NPCS: NpcProfile[] = [
  { name: 'Arthur Pendelton', initials: 'AP', color: '#f29f05', role: 'Suncrest Rentals Manager' },
  { name: 'Mina Al-Mansoor', initials: 'MA', color: '#2da8b8', role: 'Harbor Courier Lead' },
];

const SURPRISE_EXTRA_CARS: Array<{
  carLabel: string;
  violation: ViolationReason;
  streetDesc: string;
}> = [
  {
    carLabel: 'Silver Fleet Sedan',
    violation: 'No-Parking Red Curb',
    streetDesc: 'North Blvd — Overnight Tow Lot',
  },
  {
    carLabel: 'Yellow Courier Van',
    violation: 'Double-Parked',
    streetDesc: 'East Ave — Morning Loading Zone',
  },
  {
    carLabel: 'White Rental Hatch',
    violation: 'Blocking Crosswalk',
    streetDesc: 'South Blvd — Night Shift Sweep',
  },
];

const FAKE_STREETS = [
  'Harbor Pier Metered Lot',
  'North Blvd Legal Garage',
  'Civic Plaza Visitor Bay',
  'West Ave Paid Parking',
];

let encounterCounter = 1;

function payoutMultiplier(payoutLevel: number): number {
  return 1 + (Math.max(1, payoutLevel) - 1) * 0.25;
}

function makeAggressiveQteBeats(): QteBeat[] {
  return [
    {
      prompt: 'Clipboard Throw!',
      telegraph: 'Driver hurls a heavy metal clipboard across the counter!',
      requiredAction: 'dodge',
      durationMs: 2400,
    },
    {
      prompt: 'Counter Slam!',
      telegraph: 'Driver shoves hard against the service window frame!',
      requiredAction: 'block',
      durationMs: 2250,
    },
    {
      prompt: 'De-escalate Window!',
      telegraph: 'They are catching their breath — take command firmly!',
      requiredAction: 'calm',
      durationMs: 2400,
    },
  ];
}

function buildHonestEncounter(
  records: ImpoundRecord[],
  payoutLevel: number,
  isSurprise: boolean,
): ServiceEncounter {
  const npc = HONEST_NPCS[(encounterCounter - 1) % HONEST_NPCS.length];
  const primary = records[0];
  const isMulti = records.length > 1;
  const mult = payoutMultiplier(payoutLevel);
  const baseFee = Math.round((isMulti ? 260 : 150) * mult);
  const discountedFee = Math.round(baseFee * 0.85);

  const vehicleSummary = isMulti
    ? `${records.length} Vehicles (${records.map((r) => r.carLabel).join(' & ')})`
    : primary.carLabel;

  const followUpChoices: DialogueChoice[] = [
    {
      id: 'honest-explain-clear',
      label: 'Explain safety rule politely',
      hint: 'Full fee · +10 Rep',
      tone: 'calm',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Fair enough... when you put it like that, blocking that spot was dangerous. Here is the full release fee.',
        cashEarned: baseFee,
        reputationDelta: 10,
        summary: 'Calm explanation won full payment and respect.',
      },
    },
    {
      id: 'honest-discount',
      label: `Offer 15% first-time courtesy ($${discountedFee})`,
      hint: 'Reduced fee · +14 Rep',
      tone: 'negotiate',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Thank you so much for cutting me a break! I will tell everyone Suncrest Impound treats folks fairly.',
        cashEarned: discountedFee,
        reputationDelta: 14,
        summary: 'Courtesy discount boosted town reputation.',
      },
    },
  ];

  const choices: DialogueChoice[] = [
    {
      id: 'honest-empathize',
      label: 'Calm them down & review the ticket',
      hint: 'De-escalates mood',
      tone: 'calm',
      outcome: {
        kind: 'next',
        npcReply: `Alright, deep breath... I just ran inside for five minutes near ${primary.streetDesc}. Is there really no leeway on $${baseFee}?`,
        moodDelta: 22,
        choices: followUpChoices,
      },
    },
    {
      id: 'honest-strict',
      label: `Enforce municipal code ($${baseFee} firm)`,
      hint: 'Fast full fee · +4 Rep',
      tone: 'firm',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Ugh, fine. Rules are rules I suppose. Take the money and open the gate so I can get back to work.',
        cashEarned: baseFee,
        reputationDelta: 4,
        summary: 'Collected full municipal release fee by the book.',
      },
    },
    {
      id: 'honest-negotiate-fast',
      label: `Negotiate quick release ($${discountedFee})`,
      hint: 'Quick deal · +11 Rep',
      tone: 'negotiate',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Honestly, that takes the sting out of my morning. Paying right now—I will watch the signs next time!',
        cashEarned: discountedFee,
        reputationDelta: 11,
        summary: 'Smooth negotiation earned quick cash and goodwill.',
      },
    },
  ];

  return {
    id: `enc-${encounterCounter++}`,
    npcName: npc.name,
    npcInitials: npc.initials,
    npcColor: npc.color,
    npcRole: npc.role,
    personality: 'honest',
    isMultiCar: isMulti,
    isSurpriseClaim: isSurprise,
    claimedRecordIds: records.map((r) => r.id),
    vehicleSummary,
    officialEvidence: records.map((r) => ({
      carLabel: r.carLabel,
      violation: r.violation,
      streetDesc: r.streetDesc,
    })),
    baseFee,
    initialMood: 58,
    openingLine: isMulti
      ? `Whoa, hold on—$${baseFee} to get ${records.length} cars out?! I know we parked wrong, but that fee is steep!`
      : `Hey! My ${primary.carLabel} was only sitting there for a few minutes—$${baseFee} is way too much for a simple mistake!`,
    choices,
  };
}

function buildLiarEncounter(
  records: ImpoundRecord[],
  payoutLevel: number,
  isSurprise: boolean,
): ServiceEncounter {
  const npc = LIAR_NPCS[(encounterCounter - 1) % LIAR_NPCS.length];
  const primary = records[0];
  const isMulti = records.length > 1;
  const mult = payoutMultiplier(payoutLevel);
  const baseFee = Math.round((isMulti ? 290 : 170) * mult);
  const fineBonus = Math.round(55 * mult);

  const fakeStreet = FAKE_STREETS[encounterCounter % FAKE_STREETS.length];
  const wrongViolation: ViolationReason =
    primary.violation === 'Fire Hydrant Zone' ? 'Parked on Sidewalk' : 'Fire Hydrant Zone';

  const vehicleSummary = isMulti
    ? `${records.length} Vehicles (${records.map((r) => r.carLabel).join(' & ')})`
    : primary.carLabel;

  const choices: DialogueChoice[] = [
    {
      id: 'liar-callout-true',
      label: `Show Tow Log: "${primary.violation}" at ${primary.streetDesc}`,
      hint: 'Verified evidence · Full fee + False-Dispute Fine',
      tone: 'evidence',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Wait—you have the GPS timestamp and tow photo?! ...Fine! Here is the fee AND the dispute surcharge. Just unlock my car.',
        cashEarned: baseFee + fineBonus,
        reputationDelta: 12,
        summary: `Caught liar red-handed with Tow Log evidence (+$${fineBonus} fine)!`,
      },
    },
    {
      id: 'liar-callout-wrong',
      label: `Accuse them of "${wrongViolation}" at ${fakeStreet}`,
      hint: 'Check Tow Log carefully!',
      tone: 'firm',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Hah! That is not even where my car was! Your paperwork is sloppy—I am only paying half the fee!',
        cashEarned: Math.round(baseFee * 0.55),
        reputationDelta: -6,
        summary: 'Cited the wrong violation—driver talked down the fee.',
      },
    },
    {
      id: 'liar-waive',
      label: `Skip argument & charge standard fee ($${Math.round(baseFee * 0.85)})`,
      hint: 'Avoid dispute · -2 Rep',
      tone: 'negotiate',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Smart choice not wasting my time. Here is the cash, keep your clipboard away from me.',
        cashEarned: Math.round(baseFee * 0.85),
        reputationDelta: -2,
        summary: 'Settled quickly without verifying the alibi.',
      },
    },
  ];

  return {
    id: `enc-${encounterCounter++}`,
    npcName: npc.name,
    npcInitials: npc.initials,
    npcColor: npc.color,
    npcRole: npc.role,
    personality: 'liar',
    isMultiCar: isMulti,
    isSurpriseClaim: isSurprise,
    claimedRecordIds: records.map((r) => r.id),
    vehicleSummary,
    officialEvidence: records.map((r) => ({
      carLabel: r.carLabel,
      violation: r.violation,
      streetDesc: r.streetDesc,
    })),
    baseFee,
    initialMood: 42,
    openingLine: `This is an illegal tow! I parked my ${primary.carLabel} completely legally over at ${fakeStreet}—you grabbed the wrong vehicle!`,
    choices,
  };
}

function buildAggressiveEncounter(
  records: ImpoundRecord[],
  payoutLevel: number,
  isSurprise: boolean,
): ServiceEncounter {
  const npc = AGGRESSIVE_NPCS[(encounterCounter - 1) % AGGRESSIVE_NPCS.length];
  const primary = records[0];
  const isMulti = records.length > 1;
  const mult = payoutMultiplier(payoutLevel);
  const baseFee = Math.round((isMulti ? 310 : 185) * mult);
  const beats = makeAggressiveQteBeats();

  const vehicleSummary = isMulti
    ? `${records.length} Vehicles (${records.map((r) => r.carLabel).join(' & ')})`
    : primary.carLabel;

  const choices: DialogueChoice[] = [
    {
      id: 'agg-stand-firm',
      label: 'Stand your ground & refuse free release',
      hint: 'Triggers confrontation reflex check!',
      tone: 'confront',
      outcome: {
        kind: 'qte',
        npcReply:
          'Nobody locks up my ride and talks back to me! Step out from behind that counter right now!',
        beats,
        baseFee,
      },
    },
    {
      id: 'agg-calm-attempt',
      label: `Stay calm & point to "${primary.violation}" log`,
      hint: 'Driver may still snap — stay ready!',
      tone: 'calm',
      outcome: {
        kind: 'qte',
        npcReply:
          'Do not wave a clipboard in my face! I do not care about your signs—WATCH OUT!',
        beats,
        baseFee,
      },
    },
    {
      id: 'agg-back-down',
      label: `Back down & waive half the fee ($${Math.round(baseFee * 0.5)})`,
      hint: 'Avoid fight · Low cash & -8 Rep',
      tone: 'negotiate',
      outcome: {
        kind: 'resolve',
        npcReply:
          'Yeah, that is what I thought. Take half and stay off my street next time.',
        cashEarned: Math.round(baseFee * 0.5),
        reputationDelta: -8,
        summary: 'Backed down to avoid a scuffle (reputation took a hit).',
      },
    },
  ];

  return {
    id: `enc-${encounterCounter++}`,
    npcName: npc.name,
    npcInitials: npc.initials,
    npcColor: npc.color,
    npcRole: npc.role,
    personality: 'aggressive',
    isMultiCar: isMulti,
    isSurpriseClaim: isSurprise,
    claimedRecordIds: records.map((r) => r.id),
    vehicleSummary,
    officialEvidence: records.map((r) => ({
      carLabel: r.carLabel,
      violation: r.violation,
      streetDesc: r.streetDesc,
    })),
    baseFee,
    initialMood: 18,
    openingLine: `Hey! You the one who dragged my ${primary.carLabel} off ${primary.streetDesc}?! Hand over the keys RIGHT NOW before I lose my temper!`,
    choices,
  };
}

/**
 * Creates a fresh Service Window encounter from deposited cars (or a surprise multi-car claim).
 * Cycles cleanly across Honest, Liar, and Aggressive personalities so players experience all three.
 */
export function buildServiceEncounter(
  records: ImpoundRecord[],
  payoutLevel: number,
  options?: { forcePersonality?: NpcPersonality; isSurprise?: boolean },
): ServiceEncounter {
  const personalityOrder: NpcPersonality[] = ['honest', 'liar', 'aggressive'];
  const personality =
    options?.forcePersonality ?? personalityOrder[(encounterCounter - 1) % personalityOrder.length];
  const isSurprise = Boolean(options?.isSurprise);

  if (personality === 'honest') {
    return buildHonestEncounter(records, payoutLevel, isSurprise);
  }
  if (personality === 'liar') {
    return buildLiarEncounter(records, payoutLevel, isSurprise);
  }
  return buildAggressiveEncounter(records, payoutLevel, isSurprise);
}

/**
 * Builds an occasional surprise multi-car fleet claim (e.g., 2 vehicles claimed at once).
 */
export function buildSurpriseMultiCarEncounter(
  existingRecords: ImpoundRecord[],
  payoutLevel: number,
): ServiceEncounter {
  const npc = SURPRISE_FLEET_NPCS[(encounterCounter - 1) % SURPRISE_FLEET_NPCS.length];
  const mult = payoutMultiplier(payoutLevel);
  const extraA = SURPRISE_EXTRA_CARS[encounterCounter % SURPRISE_EXTRA_CARS.length];
  const extraB = SURPRISE_EXTRA_CARS[(encounterCounter + 1) % SURPRISE_EXTRA_CARS.length];

  const evidence =
    existingRecords.length >= 2
      ? existingRecords.slice(0, 2).map((r) => ({
          carLabel: r.carLabel,
          violation: r.violation,
          streetDesc: r.streetDesc,
        }))
      : existingRecords.length === 1
        ? [
            {
              carLabel: existingRecords[0].carLabel,
              violation: existingRecords[0].violation,
              streetDesc: existingRecords[0].streetDesc,
            },
            extraA,
          ]
        : [extraA, extraB];

  const claimedIds = existingRecords.slice(0, 2).map((r) => r.id);
  const baseFee = Math.round(320 * mult);
  const bonusFine = Math.round(70 * mult);

  return {
    id: `enc-multi-${encounterCounter++}`,
    npcName: npc.name,
    npcInitials: npc.initials,
    npcColor: npc.color,
    npcRole: npc.role,
    personality: 'liar',
    isMultiCar: true,
    isSurpriseClaim: true,
    claimedRecordIds: claimedIds,
    vehicleSummary: `2 Fleet Vehicles (${evidence[0].carLabel} & ${evidence[1].carLabel})`,
    officialEvidence: evidence,
    baseFee,
    initialMood: 38,
    openingLine: `Surprise pickup—I am here to clear TWO of our company vehicles at once, and frankly our drivers swear neither car was parked illegally!`,
    choices: [
      {
        id: 'multi-evidence',
        label: `Present both Tow Logs (${evidence[0].violation} & ${evidence[1].violation})`,
        hint: `Full Multi-Car Fee + $${bonusFine} Fleet Fine · +15 Rep`,
        tone: 'evidence',
        outcome: {
          kind: 'resolve',
          npcReply:
            'Every single plate and street matches... my drivers have some explaining to do. Settling both invoices in full right now!',
          cashEarned: baseFee + bonusFine,
          reputationDelta: 15,
          summary: 'Verified multi-car fleet claim with official logs for maximum payout!',
        },
      },
      {
        id: 'multi-negotiate',
        label: `Offer Fleet Bulk Release ($${Math.round(baseFee * 0.9)})`,
        hint: 'Fast settlement · +10 Rep',
        tone: 'negotiate',
        outcome: {
          kind: 'resolve',
          npcReply:
            'Appreciate the fleet rate—wire transfer sent. We will have our drivers respect the curbs.',
          cashEarned: Math.round(baseFee * 0.9),
          reputationDelta: 10,
          summary: 'Closed a multi-car fleet release smoothly.',
        },
      },
      {
        id: 'multi-confront',
        label: 'Threaten extra storage penalties',
        hint: 'May provoke an outburst!',
        tone: 'confront',
        outcome: {
          kind: 'qte',
          npcReply:
            'Extra penalties?! You are bleeding small businesses dry—hold everything!',
          beats: makeAggressiveQteBeats(),
          baseFee: baseFee + 40,
        },
      },
    ],
  };
}
