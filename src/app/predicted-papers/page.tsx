import { permanentRedirect } from "next/navigation";
import { DEFAULT_BRANCH } from "@/lib/branches";

// GATE Saathi covers one paper (CS & IT), so there is no branch to choose.
export default function PredictedPapersPage() {
  permanentRedirect(`/predicted-papers/${DEFAULT_BRANCH.code}`);
}
