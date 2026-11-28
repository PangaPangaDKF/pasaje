// "Elegir unidad": no camera (or it failed) -> pick the driver's unit by NUMBER or NAME. The list comes from GET /units
// (online) or the phone's cached list (offline); the typed text can always be used as is ("Usar 14").
import { Pressable, Text, View } from 'react-native'
import { useState } from 'react'

import { BigButton, Field, Notice } from './ui.tsx'
import { searchUnits, unitLabel, type UnitChoice } from './units.ts'

export function UnitPicker({
  units,
  onPick,
  note,
}: {
  units: readonly UnitChoice[]
  onPick: (text: string) => void
  note?: string | null
}) {
  const [q, setQ] = useState('')
  const hits = searchUnits(units, q).slice(0, 12)
  const typed = q.trim()
  return (
    <View className="gap-3">
      <Field label="Número o nombre de la unidad" onChange={setQ} placeholder="Ej.: 14 o Petare" value={q} />
      {note ? <Notice kind="info" text={note} /> : null}
      {hits.map((u) => (
        <Pressable
          accessibilityRole="button"
          className="min-h-[72px] justify-center rounded-2xl border border-emerald-600 px-4 py-3"
          key={u.name}
          onPress={() => onPick(u.normalized_name ?? u.name)}
        >
          <Text className="text-2xl font-bold text-neutral-900 dark:text-white">{unitLabel(u.name)}</Text>
          {u.route ? <Text className="text-base text-neutral-600 dark:text-neutral-300">{u.route}</Text> : null}
          {u.active === false ? <Text className="text-base text-red-700">No activa</Text> : null}
        </Pressable>
      ))}
      {typed && !hits.length ? <Notice kind="warning" text="No está en la lista." /> : null}
      {typed ? <BigButton icon="search" label={`Usar "${typed}"`} onPress={() => onPick(typed)} variant="secondary" /> : null}
    </View>
  )
}
