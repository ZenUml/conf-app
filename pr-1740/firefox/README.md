# Three-browser checks for PR 1740

Candidate e47264e997460adc627f9ec95cc5351429501dca includes main 0bb6ad7c59c0594260e23dfd02a4fed96948bbcd. The [runner probe](https://github.com/ZenUml/conf-app/actions/runs/52012928063) at 8288de3d4dea6b67e350578a76c844d90c513c3e adds only [the temporary workflow](probe.yml) to the candidate tree.

On GitHub-hosted Ubuntu 24.04, the first job uses a run-specific cache key. It checks that the cache missed and installs Chromium, WebKit and Firefox. Three fresh runners require an exact hit on that cache and skip downloading browsers. All four run the candidate installer for WebKit and Firefox. Two runners redirect Ubuntu mirror hosts to a packet drop rule to simulate a stall. Only the two-mirror probe expects installer exit 124 within 120 seconds. Both real preview workflows treat installation failure as fatal.

The text files are selected timestamped lines from the Actions job logs. The original incident predates Firefox. Earlier two-engine results are historical and do not validate this candidate. Network timings vary.
