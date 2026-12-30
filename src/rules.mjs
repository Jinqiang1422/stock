import {maxStrategyPositions} from './risk.mjs';

// Cost is entered in 1/10000 yuan. Round up for take-profit, down for stop-loss, to the first tradable cent.
export function levels(cost){
  const units=Math.round(cost*10000);
  return {upper:Math.ceil(units*110/10000)/100,lower:Math.floor(units*95/10000)/100};
}
export const holdingDays=20;
export const rules=Object.freeze({holding:holdingDays,fee:0.15,minScore:65,minSamples:5,maxPicks:maxStrategyPositions});
