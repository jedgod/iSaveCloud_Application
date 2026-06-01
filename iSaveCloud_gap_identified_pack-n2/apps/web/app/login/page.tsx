import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';

export default function LoginPage() {
  return <main className="mx-auto flex min-h-screen max-w-md items-center p-6">
    <Card className="w-full">
      <CardHeader><CardTitle>Sign in to iSave Cloud</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <Input placeholder="Email" type="email" />
        <Input placeholder="Password" type="password" />
        <Button className="w-full">Continue</Button>
      </CardContent>
    </Card>
  </main>;
}
