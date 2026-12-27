package issuance

// Upgrade binds a candidate to a measured rollout, irrespective of which
// endpoint the operator updates first. A single-sided update repeats the
// unchanged peer's hash rather than inventing a second build.
type Upgrade struct {
	KindergartenID uint64 `json:"kindergarten_id"`
	Environment    string `json:"environment"`
	TeacherBefore  string `json:"teacher_before"`
	TeacherAfter   string `json:"teacher_after"`
	ParentBefore   string `json:"parent_before"`
	ParentAfter    string `json:"parent_after"`
}

func (u Upgrade) Digest() string { return digestRecord(u) }

func (c Catalog) CheckUpgrade(teacher, parent, candidate Receipt) error {
	_, err := c.ResolveUpgrade(teacher, parent, candidate)
	return err
}

// ResolveUpgrade verifies both copies of a two-sided plan before either
// replacement. The caller persists the plan digest between the two steps.
func (c Catalog) ResolveUpgrade(teacher, parent, candidate Receipt) (Upgrade, error) {
	var plan Upgrade
	if !digestPattern.MatchString(candidate.BuildSHA256) ||
		!c.read("upgrade-"+candidate.BuildSHA256+".json", &plan) ||
		plan.KindergartenID != teacher.KindergartenID || plan.Environment != c.Environment || candidate.Environment != c.Environment {
		return Upgrade{}, ErrEvidence
	}
	var peerBefore, peerAfter string
	switch candidate.Role {
	case "teacher":
		if candidate.Target != teacher.Target || teacher.BuildSHA256 != plan.TeacherBefore ||
			candidate.BuildSHA256 != plan.TeacherAfter || plan.TeacherBefore == plan.TeacherAfter ||
			(parent.BuildSHA256 != plan.ParentBefore && parent.BuildSHA256 != plan.ParentAfter) {
			return Upgrade{}, ErrEvidence
		}
		peerBefore, peerAfter = plan.ParentBefore, plan.ParentAfter
	case "parent":
		if candidate.Target != parent.Target || parent.BuildSHA256 != plan.ParentBefore ||
			candidate.BuildSHA256 != plan.ParentAfter || plan.ParentBefore == plan.ParentAfter ||
			(teacher.BuildSHA256 != plan.TeacherBefore && teacher.BuildSHA256 != plan.TeacherAfter) {
			return Upgrade{}, ErrEvidence
		}
		peerBefore, peerAfter = plan.TeacherBefore, plan.TeacherAfter
	default:
		return Upgrade{}, ErrEvidence
	}
	if peerBefore != peerAfter {
		var other Upgrade
		if !digestPattern.MatchString(peerAfter) || !c.read("upgrade-"+peerAfter+".json", &other) || other != plan {
			return Upgrade{}, ErrEvidence
		}
	}
	// Compatibility observations bind build content. A planned build can be
	// measured before publication but cannot be selected as a live endpoint.
	builds := func(base Receipt, first, second string) []Receipt {
		base.BuildSHA256 = first
		out := []Receipt{base}
		if first != second {
			base.BuildSHA256 = second
			out = append(out, base)
		}
		return out
	}
	if err := c.CheckMatrix(builds(teacher, plan.TeacherBefore, plan.TeacherAfter), builds(parent, plan.ParentBefore, plan.ParentAfter)); err != nil {
		return Upgrade{}, err
	}
	return plan, nil
}
