"use client";
import { useEffect, useState } from "react";
export default function BrandLabel({fallback="LUCKYCHAIN"}:{fallback?:string}) {
  const [brand,setBrand]=useState(fallback);
  useEffect(()=>{const api=process.env.NEXT_PUBLIC_PLAN_B_API_URL||"http://localhost:4000";fetch(api+"/api/settings",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(d=>{if(d?.brandName)setBrand(d.brandName)}).catch(()=>{});},[fallback]);
  return <>{brand}</>;
}
