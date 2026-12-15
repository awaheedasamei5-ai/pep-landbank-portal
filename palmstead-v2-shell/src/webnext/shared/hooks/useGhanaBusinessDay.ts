"use client";

import { useEffect, useState } from 'react';
import { ghanaBusinessDay, watchGhanaBusinessDay } from '../lib/ghanaDayClock';

export function useGhanaBusinessDay() {
  const [day, setDay] = useState(ghanaBusinessDay);
  useEffect(() => watchGhanaBusinessDay(setDay, window, document), []);
  return day;
}
