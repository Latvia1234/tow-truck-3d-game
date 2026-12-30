import type { DispatchCall, ViolationReason } from '../types/game';

interface CallerPersona {
  name: string;
  initials: string;
  color: string;
}

const CITIZEN_CALLERS: CallerPersona[] = [
  { name: 'Elena Vance', initials: 'EV', color: '#2da8b8' },
  { name: 'Marcus Cho', initials: 'MC', color: '#e0523c' },
  { name: 'Sofia Morales', initials: 'SM', color: '#f29f05' },
  { name: 'Devon Brooks', initials: 'DB', color: '#48a868' },
  { name: 'Clara Lindqvist', initials: 'CL', color: '#c96845' },
  { name: 'Tariq Hassan', initials: 'TH', color: '#3e89c9' },
  { name: 'Naomi Tanaka', initials: 'NT', color: '#b85c8a' },
  { name: 'Leo Santoro', initials: 'LS', color: '#6b9e59' },
];

const COMPLAINT_TEMPLATES: Record<ViolationReason, string[]> = {
  'Fire Hydrant Zone': [
    'Someone parked dead in front of the fire hydrant by my shop—can you clear it?',
    'A car has been sitting on the red hydrant zone for an hour. Fire lane is completely blocked!',
  ],
  'Blocking Crosswalk': [
    'There is a car stopped right across the pedestrian crosswalk. Folks are having to walk into traffic!',
    'Driver just abandoned their car smack on top of the crosswalk stripes. Please tow it out!',
  ],
  'Parked on Sidewalk': [
    'A car hopped the curb and parked straight across the walkway—strollers cannot get past!',
    'Someone drove right onto the sidewalk outside our storefront and walked away!',
  ],
  'Double-Parked': [
    'Double-parked vehicle sitting in the live lane and backing up the whole block!',
    'Someone left their flashers on and blocked half the avenue—dispatch a tow ASAP!',
  ],
  'No-Parking Red Curb': [
    'Car parked along the red loading zone again. Our morning delivery truck has nowhere to pull in!',
    'Illegally parked along the red no-parking curb—please come haul it to the Car Dump!',
  ],
};

let callSequence = 1;

export function createCitizenDispatchCall(params: {
  violatorId: string;
  carLabel: string;
  reason: ViolationReason;
  streetDesc: string;
  x: number;
  z: number;
  rewardCash: number;
  witnessName?: string;
}): DispatchCall {
  const persona = CITIZEN_CALLERS[(callSequence - 1) % CITIZEN_CALLERS.length];
  const callerName = params.witnessName ?? persona.name;
  const callerInitials = callerName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
  const templates = COMPLAINT_TEMPLATES[params.reason];
  const message = templates[(callSequence - 1) % templates.length];

  const call: DispatchCall = {
    id: `call-${callSequence++}`,
    violatorId: params.violatorId,
    callerName,
    callerInitials: callerInitials || persona.initials,
    callerColor: persona.color,
    message,
    streetDesc: params.streetDesc,
    carLabel: params.carLabel,
    reason: params.reason,
    rewardCash: params.rewardCash,
    x: params.x,
    z: params.z,
    isAccepted: false,
    timestampMs: Date.now(),
  };
  return call;
}
