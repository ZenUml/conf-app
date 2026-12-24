# WebKit installation on Ubuntu 24.04

The [original main run](https://github.com/ZenUml/conf-app/actions/runs/51469081140/job/159053543141) at 56cad894bcf8447351fb3ac92abeadaf775188af hit the 12-minute job timeout. The PR base is 96666915941678750effc9091378885b6efaf4db. [Viewer preview](https://github.com/ZenUml/conf-app/actions/runs/51486334842/job/159111345144) runs the candidate 50c0e953b87e685fa75d22e040a88fa40e80d4be.

## Fault injection

The [first probe](https://github.com/ZenUml/conf-app/actions/runs/51484321860/job/159104321970) ran the installer from 98b094cc9b64abf9bd691107fc601d62cdfc445d on an Azure runner. Blocking Azure and archive.ubuntu.com produced exit 124 after 330 seconds, failing the 120-second assertion.

The [three-case probe](https://github.com/ZenUml/conf-app/actions/runs/51485890558) used 2352f63e76d8bba341858743add099f77aa8ac4b. Its installer is byte-identical to the PR head. See [probe.yml](probe.yml) for the separate test workflow. It redirects the runner's first one or two Ubuntu mirrors to an address whose packets are dropped. The first mirror depends on runner location. The second was archive.ubuntu.com in both fault cases.

| Case | Installer | Browser tests |
|---|---|---|
| [Normal](159109525154.txt) | 21 s | 46 passed |
| [Azure blocked](159109524945.txt) | Retried after 20 s, installed in 91 s total | 46 passed |
| [EC2 and Ubuntu archive blocked](159109524582.txt) | Retried once, exit 124 after 110 s | Installation failed as expected. Only the probe accepts this exit. |

The text files contain timestamped excerpts from GitHub Actions job logs, named by job ID. Screenshots show public GitHub Actions pages in Chromium at 1440 × 1060 with full-page capture. Network speed and package counts vary. Two failed downloads fail the real job. The timeout covers downloads, leaving dpkg to finish offline under the unchanged job limit.
