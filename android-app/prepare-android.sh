#!/usr/bin/env bash
# ปรับโปรเจกต์ Android ที่ "npx cap add android" สร้างขึ้น: ไอคอน หน้าเปิดแอป สีแถบ และสิทธิ์กล้อง
set -euo pipefail
cd "$(dirname "$0")"
RES=android/app/src/main/res
cp -r res/. "$RES/"
find "$RES" -name 'splash.png' -exec cp splash.png {} \;
MAN=android/app/src/main/AndroidManifest.xml
grep -q 'android.permission.CAMERA' "$MAN" || sed -i 's#<uses-permission android:name="android.permission.INTERNET" />#<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.CAMERA" />#' "$MAN"
# สีแถบสถานะ/แถบนำทางให้เข้ากับแอป
STY="$RES/values/styles.xml"
if ! grep -q 'statusBarColor' "$STY"; then
  sed -i 's#<style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">#<style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">\n        <item name="android:statusBarColor">\#062a52</item>\n        <item name="android:navigationBarColor">\#062a52</item>#' "$STY"
fi
echo "prepared"
