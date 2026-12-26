import { describe, expect, it } from 'vitest'
import {
  as_logical,
  as_physical,
  FenwickCollection,
  FlushableCollection,
} from '../src/index.js'

describe('FenwickCollection (PMA + Order-Statistics Fenwick Tree + Handle/Slot)', () => {
  it('1. Сохраняет стабильные хендлы при переходах dense -> sparse (PMA), _redistribute и _grow', () => {
    const col = new FenwickCollection<string>(16, 8)

    // Наполняем в плотном режиме (handles: 0, 1, 2, 3)
    col.attach(['A', 'B', 'C', 'D'])
    expect(col.$size).toBe(4)

    // Вставка в середину переводит коллекцию в разреженный PMA и провоцирует ребалансировки
    for (let i = 0; i < 40; i++) {
      col.insert(as_logical(1), `ins_${i}`)
    }

    expect(col.$size).toBe(44)

    // Исходные физические хендлы (0='A', 1='B', 2='C', 3='D') обязаны указывать на свои элементы после всех перебалансировок!
    expect(col.$at(as_physical(0))).toBe('A')
    expect(col.$at(as_physical(1))).toBe('B')
    expect(col.$at(as_physical(2))).toBe('C')
    expect(col.$at(as_physical(3))).toBe('D')

    // Проверяем O(log N) трансляцию физического хендла в текущий логический индекс
    expect(col.$to_logical(as_physical(0))).toBe(0)
    expect(col.$to_logical(as_physical(1))).toBe(41)
    expect(col.$to_logical(as_physical(2))).toBe(42)
    expect(col.$to_logical(as_physical(3))).toBe(43)
  })

  it('2. Корректно работает в плотном режиме с дырками ($remove без insert) и при shrink()', () => {
    const col = new FenwickCollection<number>(16, 16)
    col.attach([10, 20, 30, 40, 50])

    // Удаляем элементы из середины без перехода в PMA (включается _has_holes + Fenwick)
    col.$remove(as_physical(1)) // удаляем 20
    col.$remove(as_physical(3)) // удаляем 40

    expect(col.$size).toBe(3)
    expect(col.$to_logical(as_physical(0))).toBe(0)
    expect(col.$to_logical(as_physical(2))).toBe(1)
    expect(col.$to_logical(as_physical(4))).toBe(2)

    expect(col.$to_physical(as_logical(0))).toBe(0)
    expect(col.$to_physical(as_logical(1))).toBe(2)
    expect(col.$to_physical(as_logical(2))).toBe(4)

    // Сжимаем дырки
    col.shrink()
    expect(col.serialize((x) => x)).toEqual([10, 30, 50])
  })

  it('3. Стресс-тест: 500 случайных операций (add, insert, remove, swap) совпадают с эталонным массивом', () => {
    const col = new FenwickCollection<number>(16, 16)
    const ref: number[] = []

    let seed = 1337
    const rand = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }

    for (let step = 0; step < 500; step++) {
      const op = rand()
      if (op < 0.35 || ref.length === 0) {
        const val = step
        col.add(val)
        ref.push(val)
      } else if (op < 0.65) {
        const idx = Math.floor(rand() * (ref.length + 1))
        const val = step * 10
        col.insert(as_logical(idx), val)
        ref.splice(idx, 0, val)
      } else if (op < 0.85) {
        const idx = Math.floor(rand() * ref.length)
        col.remove(as_logical(idx))
        ref.splice(idx, 1)
      } else {
        const i = Math.floor(rand() * ref.length)
        const j = Math.floor(rand() * ref.length)
        col.swap(as_logical(i), as_logical(j))
        const tmp = ref[i]
        ref[i] = ref[j]
        ref[j] = tmp
      }
    }

    const actual: number[] = []
    col.for_each((item, idx) => {
      expect(idx).toBe(actual.length)
      actual.push(item)
    })

    expect(actual).toEqual(ref)
    expect(col.$size).toBe(ref.length)
  })
})

describe('FlushableCollection (Double-Buffered Deltas)', () => {
  interface Row {
    id: number
    label: string
    selected: boolean
  }

  it('4. Двойная буферизация flush() и нормализация флагов replaces / clears / addes', () => {
    const list = FlushableCollection.fenwick<Row>(16)

    // 1. Первичное наполнение
    list.attach([
      { id: 1, label: 'One', selected: false },
      { id: 2, label: 'Two', selected: false },
    ])
    const d1 = list.flush()
    expect(d1.addes).toBe(2)
    expect(d1.replaces).toBe(false)
    expect(d1.clears).toBe(false)

    // Повторный flush без изменений должен вернуть пустую дельту
    const dEmpty = list.flush()
    expect(dEmpty.addes).toBe(0)
    expect(dEmpty.update_ids).toHaveLength(0)

    // 2. Полная замена через deserialize -> clears + addes сворачиваются в replaces = true!
    list.deserialize([
      { id: 10, label: 'Ten', selected: true },
      { id: 20, label: 'Twenty', selected: false },
      { id: 30, label: 'Thirty', selected: false },
    ])
    const dReplace = list.flush()
    expect(dReplace.replaces).toBe(true)
    expect(dReplace.clears).toBe(false)
    expect(dReplace.addes).toBe(0)

    // 3. Точечная мутация поля и swap
    list.mutate_field(1, 'label', (s) => `${s}!`)
    list.swap(0, 2)
    const dOps = list.flush()
    expect(dOps.update_ids).toEqual([1])
    expect(dOps.update_keys).toEqual(['label'])
    expect(dOps.update_items[0].label).toBe('Twenty!')
    expect(dOps.swaps.get(as_logical(0))).toBe(2)

    // 4. Очистка -> clears = true
    list.clear()
    const dClear = list.flush()
    expect(dClear.clears).toBe(true)
    expect(dClear.replaces).toBe(false)
  })

  it('5. Drop по физическому хендлу ($index) удаляет верный логический элемент за O(log N)', () => {
    const list = FlushableCollection.fenwick<string>(16)
    list.attach(['Row 0', 'Row 1', 'Row 2', 'Row 3'])
    list.flush()

    // Вставляем новый элемент в начало — физический хендл 2 ('Row 2') теперь на логическом индексе 3
    list.insert(0, 'Inserted Head')
    expect(list.index_of(2)).toBe(3)

    // Удаляем по оригинальному физическому хендлу 2
    list.drop(2)
    const delta = list.flush()

    expect(Array.from(delta.removes)).toEqual([3])
    expect(list.serialize((x) => x)).toEqual(['Inserted Head', 'Row 0', 'Row 1', 'Row 3'])
  })

  it('6. Микробенчмарк производительности (10k append + 2k mid-inserts + 1k partial updates)', () => {
    const list = FlushableCollection.fenwick<Row>(16)

    const t0 = performance.now()
    const batch: Row[] = Array.from({ length: 10_000 }, (_, i) => ({
      id: i,
      label: `Item ${i}`,
      selected: false,
    }))
    list.attach(batch)
    list.flush()
    const tAttach = performance.now() - t0

    const t1 = performance.now()
    for (let i = 0; i < 2_000; i++) {
      list.insert(500 + i, { id: 10_000 + i, label: `Mid ${i}`, selected: false })
    }
    list.flush()
    const tInsert = performance.now() - t1

    const t2 = performance.now()
    for (let i = 0; i < 10_000; i += 10) {
      list.mutate_field(i, 'label', (l) => `${l} !!!`)
    }
    const delta = list.flush()
    const tPatch = performance.now() - t2

    expect(delta.update_ids).toHaveLength(1000)
    expect(tAttach).toBeLessThan(50)
    expect(tInsert).toBeLessThan(150)
    expect(tPatch).toBeLessThan(20)
  })
})
