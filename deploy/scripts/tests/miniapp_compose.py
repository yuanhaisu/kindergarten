"""Offline Compose contract check. No daemon, project .env, or real deploy files."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


DEPLOY = Path(__file__).resolve().parents[2]
DIGEST = "sha256:" + "a" * 64


def compose(target, dedicated=False, digest=DIGEST):
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        fixture = root / ".env"
        fixture.write_text(
            "ACR_REGISTRY=registry.invalid\nACR_NAMESPACE=fixture\nIMAGE_TAG=offline\n"
            "MIGRATE_MYSQL_DSN=dummy-migrate\nSTAGING_MYSQL_ROOT_PASSWORD=dummy\n"
            "STAGING_MYSQL_USER=fixture\nSTAGING_MYSQL_PASSWORD=dummy\nSTAGING_REDIS_PASSWORD=dummy\n",
            encoding="utf8",
        )
        environ = {k: v for k, v in os.environ.items() if k.upper() in {"PATH", "SYSTEMROOT", "WINDIR", "PATHEXT"}}
        environ["DOCKER_CONFIG"] = folder
        environ["COMPOSE_PATH_SEPARATOR"] = ":"
        environ["COMPOSE_FILE"] = "docker-compose.yml"
        if digest is not None:
            environ["IMAGE_DIGEST"] = digest
        shutil.copyfile(DEPLOY / f"docker-compose.{target}.yml", root / "docker-compose.yml")
        for suffix in ("override", "local"):
            (root / f"docker-compose.{suffix}.yml").write_text("invalid: must-not-load\n", encoding="utf8")
        args = ["docker-compose"] if os.name == "nt" else ["docker", "compose"]
        if dedicated:
            overlay = "docker-compose.staging-dedicated.yml"
            shutil.copyfile(DEPLOY / overlay, root / overlay)
            environ["COMPOSE_FILE"] += ":" + overlay
        args += ["--profile", "*", "config", "--no-path-resolution", "--format", "json"]
        config = subprocess.check_output(args, cwd=folder, env=environ, stderr=subprocess.PIPE)
        return json.loads(config)["services"]


class MiniappCompose(unittest.TestCase):
    def check_profile(self, target, profile, dedicated=False):
        services = compose(target, dedicated)
        api = services["api"]
        self.assertEqual(api["image"], f"registry.invalid/fixture/kindergarten-server@{DIGEST}")
        self.assertEqual(api["environment"]["KINDERGARTEN_MINIAPP_PROFILE"], profile)
        self.assertEqual(api["environment"]["CONFIG_PATH"], "/etc/kindergarten/app.ini")
        self.assertNotIn("MYSQL_DSN", api["environment"])
        self.assertFalse(any(key.startswith("WECHAT_") for key in api["environment"]))
        mounts = {v["target"]: v for v in api["volumes"]}
        expected = {"/etc/kindergarten/app.ini": "app.ini"}
        if profile != "shared-staging":
            expected.update({"/run/kindergarten/credentials": "credentials", "/run/kindergarten/releases": "releases"})
        self.assertEqual(set(mounts), set(expected))
        for path, name in expected.items():
            volume = mounts[path]
            self.assertEqual(volume["source"], f"/etc/kindergarten/{target}/{name}")
            self.assertEqual(volume["type"], "bind")
            self.assertTrue(volume["read_only"])
            self.assertFalse(volume.get("bind", {}).get("create_host_path", False))
        for name in ("seedbase", "migrate"):
            job = services[name]
            self.assertEqual(job["image"], api["image"])
            self.assertEqual(job["volumes"], [mounts["/etc/kindergarten/app.ini"]])
            self.assertNotIn("KINDERGARTEN_MINIAPP_PROFILE", job["environment"])
            self.assertEqual(job["environment"].get("MYSQL_DSN"), "dummy-migrate" if name == "migrate" else None)
        self.assertEqual(services["seedbase"]["entrypoint"], ["/app/kindergarten-seedbase"])
        self.assertEqual(services["migrate"]["entrypoint"], ["/app/kindergarten-migrate", "deploy-up"])

    def test_production(self):
        self.check_profile("prod", "production")

    def test_shared_staging(self):
        self.check_profile("staging", "shared-staging")

    def test_dedicated_staging(self):
        self.check_profile("staging", "staging", dedicated=True)

    def test_old_image_tag_alone_cannot_select_a_build(self):
        for target in ("prod", "staging"):
            with self.subTest(target=target):
                with self.assertRaises(subprocess.CalledProcessError) as failure:
                    compose(target, digest=None)
                self.assertIn(b"IMAGE_DIGEST", failure.exception.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
