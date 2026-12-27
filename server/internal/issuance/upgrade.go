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

func (c Catalog) CheckUpgrade(teacher, parent, candidate Receipt) error {
	var plan Upgrade
	if !digestPattern.MatchString(candidate.BuildSHA256) ||
		!c.read("upgrade-"+candidate.BuildSHA256+".json", &plan) ||
		plan.KindergartenID != teacher.KindergartenID || plan.Environment != c.Environment || candidate.Environment != c.Environment {
		return ErrEvidence
	}
	switch candidate.Role {
	case "teacher":
		if candidate.Target != teacher.Target || teacher.BuildSHA256 != plan.TeacherBefore ||
			candidate.BuildSHA256 != plan.TeacherAfter || plan.TeacherBefore == plan.TeacherAfter ||
			(parent.BuildSHA256 != plan.ParentBefore && parent.BuildSHA256 != plan.ParentAfter) {
			return ErrEvidence
		}
	case "parent":
		if candidate.Target != parent.Target || parent.BuildSHA256 != plan.ParentBefore ||
			candidate.BuildSHA256 != plan.ParentAfter || plan.ParentBefore == plan.ParentAfter ||
			(teacher.BuildSHA256 != plan.TeacherBefore && teacher.BuildSHA256 != plan.TeacherAfter) {
			return ErrEvidence
		}
	default:
		return ErrEvidence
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
	return c.CheckMatrix(builds(teacher, plan.TeacherBefore, plan.TeacherAfter), builds(parent, plan.ParentBefore, plan.ParentAfter))
}
