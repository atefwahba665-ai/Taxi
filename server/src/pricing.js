export function calculateFare({ distanceKm, vehicle, bagCount = 0, bagType = "small", returnTrip = false, holdMinutes = 0 }) {
  const distance = Number(distanceKm);
  const start = Number(vehicle.start_price);
  const km = Number(vehicle.km_price);
  if (!Number.isFinite(distance) || distance < 0) throw new Error("Invalid distance");
  if (!Number.isFinite(start) || !Number.isFinite(km)) throw new Error("Invalid vehicle pricing");

  const bagRate = bagType === "large" ? 2 : bagType === "medium" ? 1 : 0;
  const baggageFee = Number(bagCount) * distance * bagRate;
  const outbound = Math.max(25, start + distance * km + baggageFee);
  const waitingFee = holdMinutes > 10 ? (holdMinutes - 10) : 0;
  const total = returnTrip ? outbound * 2.5 + waitingFee : outbound;
  return {
    outbound: roundMoney(outbound),
    baggageFee: roundMoney(baggageFee),
    waitingFee: roundMoney(waitingFee),
    total: roundMoney(total)
  };
}

export function commissionSplit(total) {
  return {
    owner: roundMoney(total * 0.15),
    employee: roundMoney(total * 0.15),
    driver: roundMoney(total * 0.70)
  };
}

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
