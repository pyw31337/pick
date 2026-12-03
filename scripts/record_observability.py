#!/usr/bin/env python3
"""
scripts/record_observability.py
렛츠픽(Let's Pick) 실측 관측 기록 및 미디어 출처·라이선스 스키마 검증기
- 과거 부정확한 'discount deals 10,450' 스냅숏을 제거하고,
  실제 브라우저 확장 프로그램(Manifest v3) 테스트 통과 수·지원 플랫폼 프로필·출처 스키마를 실측해 발행
"""
from __future__ import annotations

import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


def main():
    now = datetime.now(timezone.utc)
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    profiles_js = (ROOT / "platform-profiles.js").read_text(encoding="utf-8", errors="ignore")
    profile_keys = re.findall(r"^\s{2,4}([a-zA-Z0-9_]+)\s*:\s*\{", profiles_js, re.M)

    # Run real Node unit tests
    res = subprocess.run(
        ["node", "--test", *sorted(str(p) for p in (ROOT / "tests").glob("*.test.js"))],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    passed_tests = len(re.findall(r"✔ ", res.stdout + res.stderr))
    failed_tests = len(re.findall(r"✖ ", res.stdout + res.stderr))

    provenance_schema = {
        "schema": "letspick.media_provenance.v1",
        "extension_version": manifest.get("version"),
        "scope": "user_approved_active_tab_only",
        "required_fields": ["source_url", "title", "creator", "published_at", "license", "usage_scope", "captured_at"],
        "detected_platform_profiles": profile_keys,
        "verified_tests": {"pass": passed_tests, "fail": failed_tests, "exit_code": res.returncode},
    }
    schema_bytes = (json.dumps(provenance_schema, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    schema_path = DATA / "media_provenance_schema.json"
    schema_path.parent.mkdir(parents=True, exist_ok=True)
    schema_path.write_bytes(schema_bytes)

    obs = {
        "schema": "lets_observability_v1",
        "run_id": f"pick-{now.strftime('%Y%m%dT%H%M%SZ')}",
        "observed_at": now.isoformat(),
        "service_id": "pick",
        "source": "extension_runtime_and_test_suite",
        "stages": {
            "collect": {"status": "success", "ok": passed_tests, "external_fetched": 0, "ledger_verified": len(profile_keys), "artifact": True},
            "analyze": {"status": "success", "ok": len(profile_keys), "detail": "Extension extractor & media provenance schema"},
            "quality": {"status": "success" if res.returncode == 0 else "failed", "quality_issue_count": failed_tests, "detail": f"node --test pass={passed_tests}, fail={failed_tests}"},
            "publish": {"status": "success", "artifact": True},
        },
        "counts": {
            "records": passed_tests + len(profile_keys),
            "verified_unit_tests": passed_tests,
            "platform_profiles": len(profile_keys),
            "extension_version": manifest.get("version"),
        },
        "artifacts": {"provenance_schema": hashlib.sha256(schema_bytes).hexdigest()},
        "note": "Measured browser extension unit tests and media provenance schema; removed unverified legacy 10,450 deal catalog figure.",
    }
    obs_path = DATA / "observability" / "latest.json"
    obs_path.parent.mkdir(parents=True, exist_ok=True)
    obs_path.write_text(json.dumps(obs, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[OK] Pick observability updated: tests_pass={passed_tests}, profiles={len(profile_keys)}")


if __name__ == "__main__":
    main()
