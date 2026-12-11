// ตั้งค่าการเชื่อมต่อ Supabase ของโปรเจกต์ NUMPON-SME
// เอาค่าจาก Supabase Dashboard → Project Settings → API
// anon key เป็นคีย์สาธารณะ ใส่ในหน้าเว็บได้ ข้อมูลถูกป้องกันด้วย Row Level Security
// ห้ามใส่ service_role key ในไฟล์นี้เด็ดขาด
// ถ้าเปลี่ยนเป็นค่า YOUR-PROJECT แอปจะทำงานแบบออฟไลน์ เก็บข้อมูลในเบราว์เซอร์
window.NP_CONFIG = {
  SUPABASE_URL: 'https://kmwfseuitqgevyxfyfqm.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imttd2ZzZXVpdHFnZXZ5eGZ5ZnFtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwMDIwNzIsImV4cCI6MjExMjU3ODA3Mn0.HTEJS4xszKASu2tWT8jl_ApSofOUQq_I9x-l3UKk2uo'
};
