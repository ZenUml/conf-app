# Every load

`amber` = `dc-pin--stale` (edited), `current` = green. Two states in one cell are the two pins in DOM order (placed on v1, placed on v2).

| Run | Load | Cache entry at start | Diagram drawn before fetch answered | Fetch answered (s) | Pin states in order | Final |
|---|---|---|---|---|---|---|
| profile1 (prof1) | 1 | v2 | no | 25.8 | amber,amber | amber,amber |
| profile1 (prof1) | 2 | v3 | no | 19.9 | amber,amber | amber,amber |
| profile1 (prof1) | 3 | v3 | no | 21.2 | amber,amber | amber,amber |
| profile1 (prof1) | 4 | v3 | no | 20.2 | amber,amber | amber,amber |
| profile1 (prof1) | 5 | v3 | no | 20.0 | amber,amber | amber,amber |
| profile1 (prof1) | 6 | v3 | no | 25.8 | amber,amber | amber,amber |
| profile1 (prof1) | 7 | v3 | no | 23.9 | amber,amber | amber,amber |
| profile1 (prof1) | 8 | v3 | no | 20.0 | amber,amber | amber,amber |
| profile1 (prof1) | 9 | v3 | no | 20.5 | amber,amber | amber,amber |
| profile1 (prof1) | 10 | v3 | no | 21.2 | amber,amber | amber,amber |
| profile2 (prof2) | 1 | v2 | no | 30.6 | amber,amber | amber,amber |
| profile2 (prof2) | 2 | v3 | no | 20.0 | amber,amber | amber,amber |
| profile2 (prof2) | 3 | v3 | no | 20.7 | amber,amber | amber,amber |
| profile2 (prof2) | 4 | v3 | no | 18.4 | amber,amber | amber,amber |
| profile2 (prof2) | 5 | v3 | no | 18.7 | amber,amber | amber,amber |
| profile2 (prof2) | 6 | v3 | no | 23.5 | amber,amber | amber,amber |
| profile2 (prof2) | 7 | v3 | no | 26.5 | amber,amber | amber,amber |
| profile2 (prof2) | 8 | v3 | no | 20.0 | amber,amber | amber,amber |
| profile2 (prof2) | 9 | v3 | no | 20.7 | amber,amber | amber,amber |
| profile2 (prof2) | 10 | v3 | no | 20.0 | amber,amber | amber,amber |
| profile3 (prof3) | 1 | v2 | no | 21.6 | amber,amber | amber,amber |
| profile3 (prof3) | 2 | v3 | no | 20.2 | amber,amber | amber,amber |
| profile3 (prof3) | 3 | v3 | no | 20.2 | amber,amber | amber,amber |
| profile3 (prof3) | 4 | v3 | no | 20.5 | amber,amber | amber,amber |
| profile3 (prof3) | 5 | v3 | no | 20.0 | amber,amber | amber,amber |
| profile3 (prof3) | 6 | v3 | no | 27.0 | amber,amber | amber,amber |
| profile3 (prof3) | 7 | v3 | no | 24.0 | amber,amber | amber,amber |
| profile3 (prof3) | 8 | v3 | no | 20.2 | amber,amber | amber,amber |
| profile3 (prof3) | 9 | v3 | no | 21.8 | amber,amber | amber,amber |
| profile3 (prof3) | 10 | v3 | no | 21.8 | amber,amber | amber,amber |
| forced-current (f1) | 1 | v3 | yes | 36.4 | amber,amber | amber,amber |
| forced-current (f1) | 2 | v3 | yes | 37.4 | amber,amber | amber,amber |
| forced-current (f1) | 3 | no reading (harness timeout) |  |  |  |  |
| forced-current (f1) | 4 | v3 | yes | 35.5 | amber,amber | amber,amber |
| forced-current (f1) | 5 | v3 | yes | 36.3 | amber,amber | amber,amber |
| forced-preedit (f2) | 1 | no reading (harness timeout) |  |  |  |  |
| forced-preedit (f2) | 2 | v2 | yes | 36.5 | amber,current → amber,amber | amber,amber |
| forced-preedit (f2) | 3 | no reading (harness timeout) |  |  |  |  |
| forced-preedit (f2) | 4 | v2 | yes | 36.2 | amber,amber | amber,amber |
| forced-preedit (f2) | 5 | v2 | yes | 35.4 | amber,amber | amber,amber |
| forced-noversion (f3) | 1 | no reading (harness timeout) |  |  |  |  |
| forced-noversion (f3) | 2 | no reading (harness timeout) |  |  |  |  |
| forced-noversion (f3) | 3 | no reading (harness timeout) |  |  |  |  |
| forced-noversion (f3) | 4 | no reading (harness timeout) |  |  |  |  |
| forced-noversion (f3) | 5 | entry, no version | yes | 35.3 | amber,amber | amber,amber |
| forced20-current (g1) | 1 | v3 | yes | 46.5 | amber,amber | amber,amber |
| forced20-current (g1) | 2 | v3 | yes | 45.8 | amber,amber | amber,amber |
| forced20-current (g1) | 3 | v3 | yes | 45.7 | amber,amber | amber,amber |
| forced20-current (g1) | 4 | v3 | yes | 55.5 | amber,amber | amber,amber |
| forced20-current (g1) | 5 | v3 | yes | 42.8 | amber,amber | amber,amber |
| forced20-preedit (g2) | 1 | v2 | yes | 47.4 | amber,current → amber,amber | amber,amber |
| forced20-preedit (g2) | 2 | v2 | yes | 47.2 | amber,current → amber,amber | amber,amber |
| forced20-preedit (g2) | 3 | v2 | yes | 50.9 | amber,current → amber,amber | amber,amber |
| forced20-preedit (g2) | 4 | v2 | yes | 55.7 | amber,current → amber,amber | amber,amber |
| forced20-preedit (g2) | 5 | v2 | yes | 44.6 | amber,current → amber,amber | amber,amber |
| forced20-noversion (g3) | 1 | entry, no version | yes | 47.1 | amber,amber | amber,amber |
| forced20-noversion (g3) | 2 | entry, no version | yes | 46.4 | amber,amber | amber,amber |
| forced20-noversion (g3) | 3 | entry, no version | yes | 50.2 | amber,amber | amber,amber |
| forced20-noversion (g3) | 4 | entry, no version | yes | 53.2 | amber,amber | amber,amber |
| forced20-noversion (g3) | 5 | entry, no version | yes | 47.2 | amber,amber | amber,amber |
| embed-warm (e1) | 1 | v3 | no | 22.8 | amber | amber |
| embed-warm (e1) | 2 | v4 | no | 17.9 | amber | amber |
| embed-warm (e1) | 3 | v4 | no | 18.5 | amber | amber |
| embed-warm (e1) | 4 | v4 | no | 18.4 | amber | amber |
| embed-warm (e1) | 5 | v4 | no | 18.9 | amber | amber |
| embed-forced20-preedit (e2) | 1 | v3 | yes | 39.3 | current → amber | amber |
| embed-forced20-preedit (e2) | 2 | v3 | yes | 43.7 | current → amber | amber |
| embed-forced20-preedit (e2) | 3 | v3 | yes | 40.3 | current → amber | amber |
