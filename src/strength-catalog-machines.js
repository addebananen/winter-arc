// More machine exercises for the Strength Hub (migration 039 and later ones generated from this file).
// Names are written in Swedish; English names live in src/i18n-en.js. Thresholds are game milestones as a
// share of body weight; machines differ, so compare on the same one.
// supabase/039_machine_row.sql holds the same list (tests/machine-lifts.test.mjs checks that).
export const machineLifts = [
  {id: 'machine-row', name: 'Maskinrodd', muscle: 'Rygg', equipment: 'Maskin', family: 'pull', pose: 'machine-row', thresholds: [0.3, 0.5, 0.7, 0.9, 1.1, 1.3], cue: 'Ställ in sätet så att handtagen är i höjd med nedre delen av bröstet och bröstet vilar mot dynan. Dra handtagen mot magen med armbågarna nära kroppen, kläm ihop skulderbladen och släpp tillbaka kontrollerat. Jämför på samma maskin.', unit: 'kg', aliases: 'Machine Row Seated Machine Row Chest Supported Machine Row maskinrodd roddmaskin rygg'},
];

export const machineLiftIds = new Set(machineLifts.map(e => e.id));
