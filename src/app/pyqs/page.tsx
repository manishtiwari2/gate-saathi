import { permanentRedirect } from "next/navigation";
import { DEFAULT_BRANCH } from "@/lib/branches";

// GATE Saathi covers one paper (CS & IT), so there is no branch to choose.
export default function PyqsPage() {
  permanentRedirect(`/pyqs/${DEFAULT_BRANCH.code}`);
}
