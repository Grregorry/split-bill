function allocate(total, weights) {
  const sum = weights.reduce((result, weight) => result + weight, 0);
  if (!sum || !total) return weights.map(() => 0);

  const divisor = BigInt(sum);
  const shares = weights.map((weight, index) => {
    const product = BigInt(total) * BigInt(weight);
    return { index, amount: Number(product / divisor), remainder: product % divisor };
  });

  const amounts = shares.map(({ amount }) => amount);
  const left = total - amounts.reduce((result, amount) => result + amount, 0);
  shares.sort((first, second) => {
    if (first.remainder === second.remainder) return first.index - second.index;
    return first.remainder > second.remainder ? -1 : 1;
  });
  for (const { index } of shares.slice(0, left)) amounts[index] += 1;
  return amounts;
}

export function calculateBill(bill) {
  const memberIds = bill.people.map(({ id }) => id);
  const unassignedIndex = memberIds.length;
  const itemShares = [...memberIds, null].map(() => 0);
  let unassignedItems = 0;

  for (const item of bill.items) {
    const claimants = new Set(item.claimants);
    if (!claimants.size) unassignedItems += 1;
    const weights = memberIds.map(id => Number(claimants.has(id)));
    weights.push(Number(!claimants.size));
    allocate(item.amount, weights).forEach((share, index) => {
      itemShares[index] += share;
    });
  }

  const subtotal = itemShares.reduce((sum, value) => sum + value, 0);
  const { tax, service, discount } = bill.charges;
  const taxShares = allocate(tax, itemShares);
  const serviceShares = allocate(service, itemShares);
  const grossShares = itemShares.map((amount, index) => amount + taxShares[index] + serviceShares[index]);
  const discounts = allocate(discount, itemShares).map((amount, index) => Math.min(amount, grossShares[index]));
  const remaining = discount - discounts.reduce((sum, value) => sum + value, 0);
  const additionalDiscounts = allocate(remaining, grossShares.map((amount, index) => amount - discounts[index]));
  const totals = grossShares.map((amount, index) => amount - discounts[index] - additionalDiscounts[index]);

  return {
    subtotal,
    total: subtotal + tax + service - discount,
    unassignedItems,
    unassigned: totals[unassignedIndex],
    people: bill.people.map(({ id }, index) => ({
      id,
      total: totals[index],
    })),
  };
}
