# @stillflow/collection

**@stillflow/collection** is a zero-dependency, data-oriented collection library built on **Packed Memory Arrays (PMA)**, **Order-Statistics Fenwick Trees**, **Handle/Slot separation**, and **double-buffered delta tracking**.

Designed for Virtual DOM-free UI engines and high-throughput reactive systems, it eliminates runtime key-diffing overhead (`Map`/`Set` lookups and LIS passes) by emitting pre-normalized, zero-allocation batch deltas directly from mutations.

---

## Key Features

* **Adaptive Dense-to-Sparse PMA (`FenwickCollection`):**
  * Starts in a contiguous dense array mode with $O(1)$ append and tail removal.
  * Lazily initializes a 32-bit occupancy bitset (`Uint32Array`) and an **Order-Statistics Fenwick Tree** upon mid-list deletions (`$remove`) or insertions (`insert`), maintaining controlled density invariants across power-of-two tree windows.
* **Stable Handle / Physical Slot Separation (`_h2s` & `_s2h`):**
  * Translates external stable creation handles (`PhysicalIndex`) to shifting physical PMA slots and current logical positions (`LogicalIndex`) in $O(\log N)$ via `Int32Array` lookup tables.
  * Elements can be dropped (`drop(handle)`) or updated (`touch_field(handle, key)`) by their original creation handle even after arbitrary mid-list insertions and PMA redistributions.
* **Double-Buffered Delta Tracking (`FlushableCollection`):**
  * Alternates between `_front` and `_back` `Delta<T>` buffers on `flush()` without allocating new delta objects per frame.
  * Automatically coalesces full-list overwrites (`clears + addes → replaces = true`) and tracks field-level mutations (`mutate_field`, `direct_mutate_field`) for single-bit dirty mask patching.
* **Fast Bitwise Iteration:**
  * Sparse traversal uses `Math.clz32` over `Uint32Array` occupancy words to skip empty PMA gaps at hardware speed.
* **Zero Runtime Dependencies:** Pure TypeScript compiled to clean ESM with full `.d.ts` declarations.

---

## Installation

```bash
npm install @stillflow/collection
```

---

## Quick Start


Double-Buffered Reactive List (FlushableCollection.fenwick)

```ts
import { FlushableCollection } from '@stillflow/collection'

interface Row {
  id: number
  label: string
  selected: boolean
}

const rows = FlushableCollection.fenwick<Row>(16)

// 1. Batch append
rows.attach([
  { id: 1, label: 'Alpha', selected: false },
  { id: 2, label: 'Beta', selected: false },
  { id: 3, label: 'Gamma', selected: false },
])
const d1 = rows.flush() // { addes: 3, replaces: false, ... }

// 2. Field-level mutation & O(1) swap
rows.direct_mutate_field(1, 'selected', true)
rows.swap(0, 2)
const d2 = rows.flush()
// d2.update_ids -> [1], d2.update_keys -> ['selected']
// d2.swaps -> Map { 0 => 2 }

// 3. Mid-list insert (transitions to sparse PMA) & drop by original creation handle
rows.insert(0, { id: 0, label: 'Head', selected: false })
rows.drop(1) // Drops original handle #1 ('Beta') in O(log N)
const d3 = rows.flush()
```

## Low-Level PMA + Fenwick Collection (FenwickCollection)

```ts
import {
  as_logical,
  as_physical,
  FenwickCollection,
} from '@stillflow/collection'

const pma = new FenwickCollection<string>(16)
pma.attach(['A', 'B', 'C']) // Handles 0, 1, 2

// Insert in the middle triggers PMA gap allocation & Fenwick tree updates
pma.insert(as_logical(1), 'Inserted')

// Original handle #1 ('B') is preserved across PMA redistributions
console.log(pma.\$at(as_physical(1))) // 'B'
console.log(pma.\$to_logical(as_physical(1))) // 2
```

## Complexity Overview


| Operation	Dense Mode |	Sparse PMA Mode	Notes |
| --- | --- |
| add(item) | $O(1)$ amortized	$O(\log^2 N)$ amortized	Direct push in dense mode |
| insert(logicalIdx, item) | $O(1)$ at tail / transitions to PMA	$O(\log^2 N)$ amortized	Local leaf shift + window rebalance |
| remove(logicalIdx) / drop(handle) | $O(1)$ at tail / $O(\log N)$ mid	$O(\log N)$	Bitset clear + Fenwick update |
| swap(i, j) | $O(1)$	$O(\log N)$	Direct slot exchange |
| mutate_field(logicalIdx, key, fn) | $O(1)$ / $O(\log N)$	Records update_keys for bitmask patch |
| index_of(handle) ($to_logical) | $O(1)$ / $O(\log N)$	$O(\log N)$	Prefix sum via Fenwick tree |
| flush() | $O(1)$ /	$O(1)$	Front/back buffer swap, zero delta allocations |


## Testing

```bash
npm test
```

Includes unit tests for Handle/Slot invariance across PMA redistributions, 500-step randomized differential fuzzing against native JS arrays, double-buffered delta coalescing, and microbenchmarks (tests/collections.test.ts).