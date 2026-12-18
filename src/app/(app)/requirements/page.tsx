// Sidebar entry: straight to the program when the user has one, else pick a program.
import { programsFor } from "@/server/delivery/context";
import { ProgramPicker } from "@/components/delivery/ui";

export default async function Page() {
  const { programs } = await programsFor("requirements");
  return <ProgramPicker section="requirements" programs={programs} />;
}
