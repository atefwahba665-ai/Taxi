import test from "node:test";
import assert from "node:assert/strict";
import { calculateFare, commissionSplit } from "../src/pricing.js";

test("applies minimum 25 EGP", () => {
  const fare=calculateFare({distanceKm:1,vehicle:{start_price:15,km_price:5},bagCount:0,bagType:"small"});
  assert.equal(fare.outbound,25);
});

test("applies bag fees by category", () => {
  const medium=calculateFare({distanceKm:10,vehicle:{start_price:15,km_price:5},bagCount:2,bagType:"medium"});
  const large=calculateFare({distanceKm:10,vehicle:{start_price:15,km_price:5},bagCount:2,bagType:"large"});
  assert.equal(medium.outbound,85);
  assert.equal(large.outbound,105);
});

test("return trip equals 250 percent of outbound", () => {
  const fare=calculateFare({distanceKm:10,vehicle:{start_price:15,km_price:5},bagCount:0,bagType:"small",returnTrip:true});
  assert.equal(fare.total,162.5);
});

test("commissions split 70/15/15", () => {
  assert.deepEqual(commissionSplit(100),{driver:70,owner:15,employee:15});
});
